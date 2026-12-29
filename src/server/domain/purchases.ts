import "server-only";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import {
  purchaseReference,
  purchaseTotals,
  type DiscountType,
  type PurchaseStatus,
  type PurchaseTotals,
} from "@/lib/purchases";
import { MAX_LINE_QUANTITY } from "@/lib/stock";
import type { ProductSearchQuery } from "@/lib/validation/products";
import type {
  PurchaseInput,
  PurchaseListQuery,
  UpdatePurchaseInput,
} from "@/lib/validation/purchases";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  batch,
  branch,
  contact,
  documentSequence,
  product,
  productPack,
  purchase,
  purchaseLine,
  unit,
  user,
} from "@/server/db/schema";
import { purchaseCharges, type ChargeSnapshot, chargeOptions } from "@/server/domain/charges";
import { DomainError } from "@/server/domain/errors";
import { productHits } from "@/server/domain/products";
import { idempotent, postStock, type Tx } from "@/server/domain/stock";
import {
  dueDateSql,
  figures,
  paidSql,
  recordPayment,
  type PaymentFigures,
} from "@/server/domain/supplier-payments";

export const canViewPurchases = (ctx: StaffContext) => ctx.permissions.has("purchases.view");
export const canManagePurchases = (ctx: StaffContext) => ctx.permissions.has("purchases.manage");

function need(ctx: StaffContext, permission: "purchases.view" | "purchases.manage") {
  if (!ctx.permissions.has(permission)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}

type Issue = { path: string; message: string };
const invalid = (issues: Issue[]) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", issues);
const notFound = () => new DomainError(404, "NOT_FOUND", "Purchase not found.");
const received = () =>
  new DomainError(
    409,
    "PURCHASE_RECEIVED",
    "A received purchase cannot be changed or deleted. Use a purchase return to correct it.",
  );
const stale = () =>
  new DomainError(409, "STALE", "Someone else changed this purchase. Reload and try again.");

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === constraint) return true;
  return e?.cause ? isUniqueViolation(e.cause, constraint) : false;
}
function referenceTaken(typed: string | null): DomainError {
  return typed
    ? new DomainError(409, "REFERENCE_TAKEN", `Reference no. ${typed} is already used.`, [
        { path: "referenceNo", message: "This reference no. is already used" },
      ])
    : new DomainError(409, "REFERENCE_TAKEN", "Could not number this purchase. Try again.");
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** What pickers show for a contact: the business name, else the person's name. */
const supplierName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

export type PurchaseRow = {
  id: string;
  referenceNo: string;
  /** ISO date. */
  purchaseDate: string;
  status: PurchaseStatus;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  subtotal: number;
  discountAmount: number;
  total: number;
  payTermValue: number | null;
  payTermUnit: "days" | "months" | null;
  addedBy: string | null;
  createdAt: string;
  updatedAt: string;
} & PaymentFigures;

export type PurchaseLineView = {
  id: string;
  lineNo: number;
  productId: string;
  productName: string;
  sku: string;
  /** The unit the line was entered in. */
  unitId: string;
  unitName: string;
  unitShortName: string;
  stockUnitShortName: string;
  packQuantity: number;
  enteredQuantity: number;
  /** Stock units. */
  quantity: number;
  /** Poisha per entered unit. */
  unitCost: number;
  lineTotal: number;
  lotNumber: string | null;
  expiryDate: string | null;
  noExpiry: boolean;
  batchId: string | null;
};

export type Purchase = PurchaseRow & {
  supplierCode: string;
  supplierMobile: string | null;
  supplierAddress: string | null;
  discountType: DiscountType;
  /** Poisha when fixed, basis points when percent. */
  discountValue: number;
  taxRateId: string | null;
  taxName: string | null;
  taxRateBp: number;
  taxAmount: number;
  shippingAmount: number;
  shippingNote: string | null;
  roundOff: number;
  note: string | null;
  receivedAt: string | null;
  lines: PurchaseLineView[];
};

const rowSelection = {
  id: purchase.id,
  referenceNo: purchase.referenceNo,
  purchaseDate: purchase.purchaseDate,
  status: purchase.status,
  branchId: purchase.branchId,
  branchName: branch.name,
  supplierId: purchase.supplierId,
  supplierName,
  subtotal: purchase.subtotal,
  discountAmount: purchase.discountAmount,
  total: purchase.total,
  payTermValue: purchase.payTermValue,
  payTermUnit: purchase.payTermUnit,
  paid: paidSql,
  addedBy: user.name,
  createdAt: purchase.createdAt,
  updatedAt: purchase.updatedAt,
};

/** A user sees the purchases of the branches they work in, within their organization. */
function visible(ctx: StaffContext): SQL {
  const ids = ctx.branches.map((b) => b.id);
  return and(
    eq(purchase.organizationId, ctx.organization.id),
    ids.length ? inArray(purchase.branchId, ids) : sql`false`,
  )!;
}

const isReceived = sql`"purchase"."status" = 'received'`;
/** Still owed on the purchase of the surrounding query, poisha; nothing before it is received. */
const dueSql = sql<number>`(case when ${isReceived} then "purchase"."total" - ${paidSql} else 0 end)`;

/** The purchases with one payment status on business day `today` (same rules as `paymentStatus`). */
function paymentFilter(payment: Exclude<PurchaseListQuery["payment"], "all">, today: string): SQL {
  const owed = sql`${isReceived} and ${paidSql} < "purchase"."total"`;
  const late = sql`coalesce(${dueDateSql} < ${today}::date, false)`;
  const part = sql`${paidSql} > 0`;
  switch (payment) {
    case "unpaid":
      return owed;
    case "paid":
      return sql`${isReceived} and ${paidSql} >= "purchase"."total"`;
    case "due":
      return sql`${owed} and not ${part} and not ${late}`;
    case "partial":
      return sql`${owed} and ${part} and not ${late}`;
    case "overdue":
      return sql`${owed} and not ${part} and ${late}`;
    case "partial_overdue":
      return sql`${owed} and ${part} and ${late}`;
  }
}

/** V01 0:48 purchases list. */
export async function listPurchases(
  ctx: StaffContext,
  q: PurchaseListQuery,
  opts: { all?: boolean } = {},
) {
  need(ctx, "purchases.view");
  const db = getDb();
  const where: SQL[] = [visible(ctx)];
  if (q.branch) where.push(eq(purchase.branchId, q.branch));
  if (q.supplier) where.push(eq(purchase.supplierId, q.supplier));
  if (q.status !== "all") where.push(eq(purchase.status, q.status));
  if (q.from) where.push(gte(purchase.purchaseDate, q.from));
  if (q.to) where.push(lte(purchase.purchaseDate, q.to));
  if (q.payment !== "all") where.push(paymentFilter(q.payment, businessDate(new Date())));
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(purchase.referenceNo, like),
        ilike(contact.businessName, like),
        ilike(contact.firstName, like),
        ilike(contact.lastName, like),
        ilike(contact.code, like),
        ilike(purchase.note, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    date: purchase.purchaseDate,
    reference: sql`lower(${purchase.referenceNo})`,
    location: sql`lower(${branch.name})`,
    supplier: sql`lower(${supplierName})`,
    status: purchase.status,
    total: purchase.total,
    due: dueSql,
    added: purchase.createdAt,
  }[q.sort];
  const from = () =>
    db
      .select(rowSelection)
      .from(purchase)
      .innerJoin(branch, eq(branch.id, purchase.branchId))
      .innerJoin(contact, eq(contact.id, purchase.supplierId))
      .leftJoin(user, eq(user.id, purchase.createdBy));
  const base = from()
    .where(and(...where))
    .orderBy(dir(sortCol), dir(purchase.createdAt), asc(purchase.id));
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [sum] = await db
    .select({
      n: count(),
      total: sql<string>`coalesce(sum(${purchase.total}), 0)::text`,
      paid: sql<string>`coalesce(sum(${paidSql}), 0)::text`,
      due: sql<string>`coalesce(sum(${dueSql}), 0)::text`,
    })
    .from(purchase)
    .innerJoin(branch, eq(branch.id, purchase.branchId))
    .innerJoin(contact, eq(contact.id, purchase.supplierId))
    .where(and(...where));
  return {
    items: rows.map((r): PurchaseRow => ({
      ...r,
      ...figures(r),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    total: sum?.n ?? 0,
    /** Grand total of every purchase that matches the filters (all pages), poisha. */
    grandTotal: Number(sum?.total ?? 0),
    /** Paid and still due over the same purchases, poisha. */
    paidTotal: Number(sum?.paid ?? 0),
    dueTotal: Number(sum?.due ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getPurchase(ctx: StaffContext, id: string): Promise<Purchase> {
  need(ctx, "purchases.view");
  return load(ctx, id);
}

async function load(ctx: StaffContext, id: string): Promise<Purchase> {
  const db = getDb();
  const [p] = await db
    .select({
      ...rowSelection,
      supplierCode: contact.code,
      supplierMobile: contact.mobile,
      supplierAddress: contact.address,
      discountType: purchase.discountType,
      discountValue: purchase.discountValue,
      taxRateId: purchase.taxRateId,
      taxName: purchase.taxName,
      taxRateBp: purchase.taxRateBp,
      taxAmount: purchase.taxAmount,
      shippingAmount: purchase.shippingAmount,
      shippingNote: purchase.shippingNote,
      roundOff: purchase.roundOff,
      note: purchase.note,
      receivedAt: purchase.receivedAt,
    })
    .from(purchase)
    .innerJoin(branch, eq(branch.id, purchase.branchId))
    .innerJoin(contact, eq(contact.id, purchase.supplierId))
    .leftJoin(user, eq(user.id, purchase.createdBy))
    .where(and(eq(purchase.id, id), visible(ctx)));
  if (!p) throw notFound();
  const lines = await db
    .select({
      id: purchaseLine.id,
      lineNo: purchaseLine.lineNo,
      productId: purchaseLine.productId,
      name: product.name,
      strength: product.strength,
      sku: product.sku,
      unitId: purchaseLine.unitId,
      unitName: unit.name,
      unitShortName: unit.shortName,
      stockUnitShortName: sql<string>`(select u.short_name from unit u where u.id = ${product.unitId})`,
      packQuantity: purchaseLine.packQuantity,
      enteredQuantity: purchaseLine.enteredQuantity,
      quantity: purchaseLine.quantity,
      unitCost: purchaseLine.unitCost,
      lineTotal: purchaseLine.lineTotal,
      lotNumber: purchaseLine.lotNumber,
      expiryDate: purchaseLine.expiryDate,
      noExpiry: purchaseLine.noExpiry,
      batchId: purchaseLine.batchId,
    })
    .from(purchaseLine)
    .innerJoin(product, eq(product.id, purchaseLine.productId))
    .innerJoin(unit, eq(unit.id, purchaseLine.unitId))
    .where(eq(purchaseLine.purchaseId, id))
    .orderBy(asc(purchaseLine.lineNo));
  return {
    ...p,
    ...figures(p),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    receivedAt: p.receivedAt ? p.receivedAt.toISOString() : null,
    lines: lines.map(({ name, strength, ...l }) => ({
      ...l,
      productName: productLabel({ name, strength }),
    })),
  };
}

export type SupplierOption = {
  id: string;
  name: string;
  payTermValue: number | null;
  payTermUnit: "days" | "months" | null;
  isActive: boolean;
};

async function suppliers(ctx: StaffContext, activeOnly: boolean): Promise<SupplierOption[]> {
  const where: SQL[] = [
    eq(contact.organizationId, ctx.organization.id),
    inArray(contact.type, ["supplier", "both"]),
  ];
  if (activeOnly) where.push(eq(contact.isActive, true));
  return getDb()
    .select({
      id: contact.id,
      name: supplierName,
      payTermValue: contact.payTermValue,
      payTermUnit: contact.payTermUnit,
      isActive: contact.isActive,
    })
    .from(contact)
    .where(and(...where))
    .orderBy(asc(sql`lower(${supplierName})`), asc(contact.id));
}

/** Selects of the list filters: the caller's branches and every supplier. */
export async function purchaseFilterOptions(ctx: StaffContext) {
  need(ctx, "purchases.view");
  return {
    branches: ctx.branches.map((b) => ({ id: b.id, name: b.name })),
    suppliers: await suppliers(ctx, false),
  };
}

/** Selects of the purchase form: the caller's branches and the active suppliers. */
export async function purchaseFormOptions(ctx: StaffContext) {
  need(ctx, "purchases.manage");
  return {
    branches: ctx.branches.map((b) => ({ id: b.id, name: b.name })),
    suppliers: await suppliers(ctx, true),
    taxRates: (await chargeOptions(getDb(), ctx.organization.id)).taxRates,
  };
}

/** A product as the purchase form needs it: its units and its default purchase price. */
export type PurchaseProduct = {
  id: string;
  name: string;
  genericName: string | null;
  strength: string | null;
  sku: string;
  /** Default purchase price per stock unit, poisha; null = not known. */
  purchasePrice: number | null;
  /** The stock unit first (quantity 1), then the pack sizes, smallest first. */
  units: { id: string; name: string; shortName: string; quantity: number }[];
  exact: boolean;
};

async function purchaseProducts(
  ctx: StaffContext,
  ids: string[],
): Promise<Map<string, Omit<PurchaseProduct, "exact">>> {
  const out = new Map<string, Omit<PurchaseProduct, "exact">>();
  if (!ids.length) return out;
  const db = getDb();
  const org = ctx.organization.id;
  const rows = await db
    .select({
      id: product.id,
      name: product.name,
      genericName: product.genericName,
      strength: product.strength,
      sku: product.sku,
      purchasePrice: product.purchasePrice,
      unitId: unit.id,
      unitName: unit.name,
      unitShortName: unit.shortName,
    })
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .where(and(eq(product.organizationId, org), inArray(product.id, ids)));
  const packs = await db
    .select({
      productId: productPack.productId,
      id: unit.id,
      name: unit.name,
      shortName: unit.shortName,
      quantity: productPack.quantity,
    })
    .from(productPack)
    .innerJoin(unit, eq(unit.id, productPack.unitId))
    .where(and(eq(productPack.organizationId, org), inArray(productPack.productId, ids)))
    .orderBy(asc(productPack.quantity), asc(unit.id));
  for (const r of rows) {
    out.set(r.id, {
      id: r.id,
      name: r.name,
      genericName: r.genericName,
      strength: r.strength,
      sku: r.sku,
      purchasePrice: r.purchasePrice,
      units: [{ id: r.unitId, name: r.unitName, shortName: r.unitShortName, quantity: 1 }],
    });
  }
  for (const k of packs) {
    out
      .get(k.productId)
      ?.units.push({ id: k.id, name: k.name, shortName: k.shortName, quantity: k.quantity });
  }
  return out;
}

/** Product picker of the purchase form: active products by name, SKU or scanned code. */
export async function searchPurchaseProducts(
  ctx: StaffContext,
  q: ProductSearchQuery,
): Promise<{ items: PurchaseProduct[] }> {
  need(ctx, "purchases.manage");
  const hits = await productHits(ctx.organization.id, q);
  const byId = await purchaseProducts(
    ctx,
    hits.map((h) => h.id),
  );
  return {
    items: hits.flatMap((h) => {
      const p = byId.get(h.id);
      return p ? [{ ...p, exact: h.exact }] : [];
    }),
  };
}

/** The products of a saved purchase, for the edit form (inactive ones included). */
export async function purchaseProductsOf(
  ctx: StaffContext,
  p: Purchase,
): Promise<Record<string, PurchaseProduct>> {
  need(ctx, "purchases.manage");
  const byId = await purchaseProducts(ctx, [...new Set(p.lines.map((l) => l.productId))]);
  return Object.fromEntries([...byId].map(([id, v]) => [id, { ...v, exact: false }]));
}

type ResolvedLine = {
  productId: string;
  unitId: string;
  packQuantity: number;
  enteredQuantity: number;
  quantity: number;
  unitCost: number;
  lotNumber: string | null;
  expiryDate: string | null;
  noExpiry: boolean;
};

/**
 * Check a purchase against the database and work out its figures. Throws one 422 that names
 * every field at fault. The products are locked against a change of unit until the
 * transaction ends.
 */
async function resolve(
  tx: Tx,
  ctx: StaffContext,
  input: PurchaseInput,
): Promise<{ lines: ResolvedLine[]; totals: PurchaseTotals; charges: ChargeSnapshot }> {
  const org = ctx.organization.id;
  const issues: Issue[] = [];
  if (!ctx.branches.some((b) => b.id === input.branchId)) {
    issues.push({ path: "branchId", message: "Choose a business location you work in" });
  }
  if (input.purchaseDate > businessDate(new Date())) {
    issues.push({ path: "purchaseDate", message: "The purchase date cannot be in the future" });
  }
  const [s] = await tx
    .select({ type: contact.type, isActive: contact.isActive })
    .from(contact)
    .where(and(eq(contact.id, input.supplierId), eq(contact.organizationId, org)))
    .for("share");
  if (!s || s.type === "customer" || !s.isActive) {
    issues.push({ path: "supplierId", message: "Choose an active supplier" });
  }
  const ids = [...new Set(input.lines.map((l) => l.productId))].sort();
  const products = await tx
    .select({ id: product.id, unitId: product.unitId, isActive: product.isActive })
    .from(product)
    .where(and(eq(product.organizationId, org), inArray(product.id, ids)))
    .orderBy(asc(product.id))
    .for("share");
  const packs = await tx
    .select({
      productId: productPack.productId,
      unitId: productPack.unitId,
      quantity: productPack.quantity,
    })
    .from(productPack)
    .where(and(eq(productPack.organizationId, org), inArray(productPack.productId, ids)));
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines: ResolvedLine[] = [];
  input.lines.forEach((l, i) => {
    const p = byId.get(l.productId);
    if (!p) return void issues.push({ path: `lines.${i}.productId`, message: "Choose a product" });
    if (!p.isActive) {
      return void issues.push({
        path: `lines.${i}.productId`,
        message: "This product is inactive. Activate it or remove the line",
      });
    }
    const packQuantity =
      l.unitId === p.unitId
        ? 1
        : packs.find((k) => k.productId === p.id && k.unitId === l.unitId)?.quantity;
    if (!packQuantity) {
      return void issues.push({
        path: `lines.${i}.unitId`,
        message: "Choose a unit of this product",
      });
    }
    const quantity = l.quantity * packQuantity;
    if (quantity > MAX_LINE_QUANTITY) {
      return void issues.push({
        path: `lines.${i}.quantity`,
        message: `At most ${MAX_LINE_QUANTITY} stock units per line`,
      });
    }
    if (input.status === "received" && !l.noExpiry && !l.expiryDate) {
      issues.push({
        path: `lines.${i}.expiryDate`,
        message: "Enter the expiry date, or tick No expiry date",
      });
    }
    lines.push({
      productId: l.productId,
      unitId: l.unitId,
      packQuantity,
      enteredQuantity: l.quantity,
      quantity,
      unitCost: l.unitCost,
      lotNumber: l.lotNumber,
      expiryDate: l.expiryDate,
      noExpiry: l.noExpiry,
    });
  });
  if (issues.length) throw invalid(issues);
  const { charges, snapshot } = await purchaseCharges(tx, org, input);
  try {
    return { lines, totals: purchaseTotals(lines, input.discount, charges), charges: snapshot };
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    throw invalid([
      /discount/i.test(err.message)
        ? { path: "discount.value", message: "Discount cannot be more than the subtotal" }
        : /round off/i.test(err.message)
          ? { path: "roundOff", message: "Round off cannot be more than the total" }
          : { path: "lines", message: "The purchase total is too large" },
    ]);
  }
}

/** Next free PO<year>/<number>; the sequence row serializes concurrent purchases. */
async function nextReference(tx: Tx, org: string): Promise<string> {
  const year = Number(businessDate(new Date()).slice(0, 4));
  for (let tries = 0; tries < 100; tries++) {
    const [r] = await tx
      .insert(documentSequence)
      .values({ organizationId: org, kind: "purchase", year, lastNumber: 1 })
      .onConflictDoUpdate({
        target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
        set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
      })
      .returning({ n: documentSequence.lastNumber });
    const reference = purchaseReference(year, r!.n);
    // Someone may have typed this very number by hand: skip it.
    const [taken] = await tx
      .select({ id: purchase.id })
      .from(purchase)
      .where(
        and(
          eq(purchase.organizationId, org),
          sql`lower(${purchase.referenceNo}) = ${reference.toLowerCase()}`,
        ),
      );
    if (!taken) return reference;
  }
  throw new Error("No free purchase reference found");
}

/** The charges of a saved purchase, so that its figures come out exactly as saved. */
export const storedCharges = (p: {
  taxRateBp: number;
  shippingAmount: number;
  roundOff: number;
}) => ({ taxRateBp: p.taxRateBp, shippingAmount: p.shippingAmount, roundOff: p.roundOff });

function header(input: PurchaseInput, totals: PurchaseTotals, charges: ChargeSnapshot) {
  return {
    branchId: input.branchId,
    supplierId: input.supplierId,
    purchaseDate: input.purchaseDate,
    payTermValue: input.payTermValue,
    payTermUnit: input.payTermUnit,
    discountType: input.discount.type,
    discountValue: input.discount.value,
    subtotal: totals.subtotal,
    discountAmount: totals.discountAmount,
    ...charges,
    taxAmount: totals.taxAmount,
    shippingAmount: totals.shippingAmount,
    roundOff: totals.roundOff,
    total: totals.total,
    note: input.note,
  };
}

async function insertLines(
  tx: Tx,
  org: string,
  purchaseId: string,
  lines: ResolvedLine[],
  totals: PurchaseTotals,
): Promise<string[]> {
  const rows = await tx
    .insert(purchaseLine)
    .values(
      lines.map((l, i) => ({
        organizationId: org,
        purchaseId,
        lineNo: i + 1,
        ...l,
        lineTotal: totals.lines[i]!.lineTotal,
      })),
    )
    .returning({ id: purchaseLine.id, lineNo: purchaseLine.lineNo });
  return rows.sort((a, b) => a.lineNo - b.lineNo).map((r) => r.id);
}

/**
 * Post a purchase whose row the caller holds locked and has found Ordered: one batch per
 * line at its cost after discount (D40), the stock itself through `postStock`, then the
 * status. All in the caller's transaction, so stock and status can never disagree.
 */
async function receive(
  tx: Tx,
  ctx: StaffContext,
  p: { id: string; branchId: string; referenceNo: string },
  lines: (ResolvedLine & { id: string })[],
  totals: PurchaseTotals,
): Promise<void> {
  const org = ctx.organization.id;
  const created = await tx
    .insert(batch)
    .values(
      lines.map((l, i) => ({
        organizationId: org,
        productId: l.productId,
        lotNumber: l.lotNumber,
        expiryDate: l.expiryDate,
        unitCost: totals.lines[i]!.stockUnitCost,
        source: "purchase" as const,
        createdBy: ctx.user.id,
      })),
    )
    .returning({ id: batch.id });
  await postStock(
    tx,
    ctx,
    lines.map((l, i) => ({
      branchId: p.branchId,
      productId: l.productId,
      batchId: created[i]!.id,
      type: "purchase" as const,
      quantity: l.quantity,
      unitCost: totals.lines[i]!.stockUnitCost,
      note: p.referenceNo,
    })),
  );
  for (const [i, l] of lines.entries()) {
    await tx.update(purchaseLine).set({ batchId: created[i]!.id }).where(eq(purchaseLine.id, l.id));
  }
  await tx
    .update(purchase)
    .set({ status: "received", receivedAt: new Date(), receivedBy: ctx.user.id })
    .where(eq(purchase.id, p.id));
  await tx.insert(auditEvent).values({
    organizationId: org,
    branchId: p.branchId,
    actorUserId: ctx.user.id,
    action: "purchase.received",
    entityType: "purchase",
    entityId: p.id,
    data: {
      referenceNo: p.referenceNo,
      total: totals.total,
      batches: lines.map((l, i) => ({ id: created[i]!.id, quantity: l.quantity })),
    },
  });
}

/**
 * D45: money handed over while the purchase is saved as Received. Same transaction as the
 * receipt, dated with the purchase. The caller holds the purchase row (it wrote it).
 */
async function payNow(
  tx: Tx,
  ctx: StaffContext,
  p: { id: string; branchId: string; supplierId: string; referenceNo: string },
  input: PurchaseInput,
  total: number,
): Promise<void> {
  if (!input.payment) return;
  if (!ctx.permissions.has("purchases.pay")) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to record payments.");
  }
  if (input.payment.amount > total) {
    throw invalid([
      { path: "payment.amount", message: "The payment cannot be more than the grand total" },
    ]);
  }
  await recordPayment(
    tx,
    ctx,
    { ...p, status: "received", total },
    {
      amount: input.payment.amount,
      method: input.payment.method,
      paidOn: input.purchaseDate,
      reference: null,
      note: null,
    },
  );
}

export type PurchaseResult = { id: string; referenceNo: string; status: PurchaseStatus };

/** D01 §5.1 add purchase: saved as Ordered, or received at once (D39). */
export async function createPurchase(
  ctx: StaffContext,
  input: PurchaseInput,
  key: string,
): Promise<{ result: PurchaseResult; replayed: boolean }> {
  need(ctx, "purchases.manage");
  const org = ctx.organization.id;
  try {
    return await getDb().transaction((tx) =>
      idempotent(tx, ctx, "purchase", key, input, async () => {
        const { lines, totals, charges } = await resolve(tx, ctx, input);
        const referenceNo = input.referenceNo ?? (await nextReference(tx, org));
        const [p] = await tx
          .insert(purchase)
          .values({
            organizationId: org,
            referenceNo,
            createdBy: ctx.user.id,
            ...header(input, totals, charges),
          })
          .returning({ id: purchase.id });
        if (!p) throw new Error("Purchase insert failed");
        const lineIds = await insertLines(tx, org, p.id, lines, totals);
        await tx.insert(auditEvent).values({
          organizationId: org,
          branchId: input.branchId,
          actorUserId: ctx.user.id,
          action: "purchase.created",
          entityType: "purchase",
          entityId: p.id,
          data: { referenceNo, total: totals.total, lines: lines.length },
        });
        if (input.status === "received") {
          await receive(
            tx,
            ctx,
            { id: p.id, branchId: input.branchId, referenceNo },
            lines.map((l, i) => ({ ...l, id: lineIds[i]! })),
            totals,
          );
          await payNow(
            tx,
            ctx,
            { id: p.id, branchId: input.branchId, supplierId: input.supplierId, referenceNo },
            input,
            totals.total,
          );
        }
        return { id: p.id, referenceNo, status: input.status };
      }),
    );
  } catch (err) {
    if (isUniqueViolation(err, "purchase_org_reference_uq")) {
      throw referenceTaken(input.referenceNo);
    }
    throw err;
  }
}

/** The purchase row, locked for this transaction; 404 outside the caller's branches. */
async function lock(tx: Tx, ctx: StaffContext, id: string) {
  const [p] = await tx
    .select()
    .from(purchase)
    .where(and(eq(purchase.id, id), eq(purchase.organizationId, ctx.organization.id)))
    .for("update");
  if (!p || !ctx.branches.some((b) => b.id === p.branchId)) throw notFound();
  return p;
}

const sameInstant = (a: Date, iso: string) => a.getTime() === new Date(iso).getTime();

/** Change an Ordered purchase; choosing Received here posts it in the same transaction. */
export async function updatePurchase(
  ctx: StaffContext,
  id: string,
  input: UpdatePurchaseInput,
): Promise<Purchase> {
  need(ctx, "purchases.manage");
  const org = ctx.organization.id;
  try {
    await getDb().transaction(async (tx) => {
      const current = await lock(tx, ctx, id);
      if (current.status === "received") throw received();
      if (!sameInstant(current.updatedAt, input.expectedUpdatedAt)) throw stale();
      const { lines, totals, charges } = await resolve(tx, ctx, input);
      const referenceNo = input.referenceNo ?? current.referenceNo;
      await tx.delete(purchaseLine).where(eq(purchaseLine.purchaseId, id));
      const lineIds = await insertLines(tx, org, id, lines, totals);
      await tx
        .update(purchase)
        .set({ referenceNo, ...header(input, totals, charges) })
        .where(eq(purchase.id, id));
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: input.branchId,
        actorUserId: ctx.user.id,
        action: "purchase.updated",
        entityType: "purchase",
        entityId: id,
        data: {
          referenceNo,
          total: { from: current.total, to: totals.total },
          lines: lines.length,
        },
      });
      if (input.status === "received") {
        await receive(
          tx,
          ctx,
          { id, branchId: input.branchId, referenceNo },
          lines.map((l, i) => ({ ...l, id: lineIds[i]! })),
          totals,
        );
        await payNow(
          tx,
          ctx,
          { id, branchId: input.branchId, supplierId: input.supplierId, referenceNo },
          input,
          totals.total,
        );
      }
    });
  } catch (err) {
    if (isUniqueViolation(err, "purchase_org_reference_uq")) {
      throw referenceTaken(input.referenceNo);
    }
    throw err;
  }
  return load(ctx, id);
}

/** Receive an Ordered purchase exactly as it was saved. */
export async function receivePurchase(
  ctx: StaffContext,
  id: string,
  expectedUpdatedAt: string,
): Promise<Purchase> {
  need(ctx, "purchases.manage");
  const org = ctx.organization.id;
  await getDb().transaction(async (tx) => {
    const current = await lock(tx, ctx, id);
    if (current.status === "received") {
      throw new DomainError(409, "ALREADY_RECEIVED", "This purchase has already been received.");
    }
    if (!sameInstant(current.updatedAt, expectedUpdatedAt)) throw stale();
    const stored = await tx
      .select()
      .from(purchaseLine)
      .where(eq(purchaseLine.purchaseId, id))
      .orderBy(asc(purchaseLine.lineNo));
    const ids = [...new Set(stored.map((l) => l.productId))].sort();
    const products = await tx
      .select({
        id: product.id,
        name: product.name,
        unitId: product.unitId,
        isActive: product.isActive,
      })
      .from(product)
      .where(and(eq(product.organizationId, org), inArray(product.id, ids)))
      .orderBy(asc(product.id))
      .for("share");
    const packs = await tx
      .select({
        productId: productPack.productId,
        unitId: productPack.unitId,
        quantity: productPack.quantity,
      })
      .from(productPack)
      .where(and(eq(productPack.organizationId, org), inArray(productPack.productId, ids)));
    for (const l of stored) {
      const p = products.find((x) => x.id === l.productId)!;
      if (!p.isActive) {
        throw new DomainError(
          409,
          "PRODUCT_INACTIVE",
          `${p.name} is inactive. Activate it, or edit the purchase and remove it.`,
        );
      }
      const now =
        l.unitId === p.unitId
          ? 1
          : packs.find((k) => k.productId === p.id && k.unitId === l.unitId)?.quantity;
      if (now !== l.packQuantity) {
        throw new DomainError(
          409,
          "PURCHASE_UNITS_CHANGED",
          `The units of ${p.name} changed after this purchase was saved. Edit the purchase and save it again.`,
        );
      }
      if (!l.noExpiry && !l.expiryDate) {
        throw new DomainError(
          409,
          "EXPIRY_MISSING",
          "Edit the purchase and enter the expiry date of every line before receiving it.",
        );
      }
    }
    // The stored discount, spread exactly as when the purchase was saved.
    const totals = purchaseTotals(
      stored,
      { type: "fixed", value: current.discountAmount },
      storedCharges(current),
    );
    await receive(tx, ctx, current, stored, totals);
  });
  return load(ctx, id);
}

export async function deletePurchase(ctx: StaffContext, id: string): Promise<void> {
  need(ctx, "purchases.manage");
  await getDb().transaction(async (tx) => {
    const current = await lock(tx, ctx, id);
    if (current.status === "received") throw received();
    await tx.delete(purchase).where(eq(purchase.id, id));
    await tx.insert(auditEvent).values({
      organizationId: ctx.organization.id,
      branchId: current.branchId,
      actorUserId: ctx.user.id,
      action: "purchase.deleted",
      entityType: "purchase",
      entityId: id,
      data: { referenceNo: current.referenceNo, total: current.total },
    });
  });
}
