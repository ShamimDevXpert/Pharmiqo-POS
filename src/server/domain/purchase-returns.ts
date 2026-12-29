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
import { formatTaka } from "@/lib/money";
import type { LedgerMethod } from "@/lib/payments";
import { productLabel } from "@/lib/products";
import {
  purchaseReturnReference,
  returnAmount,
  returnPaymentStatus,
  type ReturnPaymentStatus,
} from "@/lib/purchase-returns";
import { purchaseTotals } from "@/lib/purchases";
import type {
  PurchaseReturnInput,
  PurchaseReturnListQuery,
  ReturnSettlementInput,
} from "@/lib/validation/purchase-returns";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  batch,
  branch,
  contact,
  documentSequence,
  product,
  purchase,
  purchaseLine,
  purchaseReturn,
  purchaseReturnLine,
  purchaseReturnSettlement,
  unit,
  user,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { storedCharges } from "@/server/domain/purchases";
import { idempotent, postStock, type Tx } from "@/server/domain/stock";
import {
  lockPurchase,
  paidOf,
  recordPayment,
  reversePaymentRow,
} from "@/server/domain/supplier-payments";

export const canReturnPurchases = (ctx: StaffContext) => ctx.permissions.has("purchases.return");

function need(
  ctx: StaffContext,
  permission: "purchases.view" | "purchases.return" | "purchases.pay",
) {
  if (!ctx.permissions.has(permission)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}

type Issue = { path: string; message: string };
const invalid = (issues: Issue[]) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", issues);
const notFound = () => new DomainError(404, "NOT_FOUND", "Purchase return not found.");

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const supplierName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;

/** Refunded or adjusted so far on the return of the surrounding query, poisha. */
const settledSql =
  sql<number>`coalesce((select sum(s.amount) from purchase_return_settlement s where s.return_id = "purchase_return"."id"), 0)`.mapWith(
    Number,
  );
const dueSql = sql<number>`("purchase_return"."total" - ${settledSql})`;

/** A user sees the returns of the branches they work in, within their organization. */
function visible(ctx: StaffContext): SQL {
  const ids = ctx.branches.map((b) => b.id);
  return and(
    eq(purchaseReturn.organizationId, ctx.organization.id),
    ids.length ? inArray(purchaseReturn.branchId, ids) : sql`false`,
  )!;
}

/** One line of a received purchase, as the return form needs it. */
export type ReturnableLine = {
  purchaseLineId: string;
  lineNo: number;
  productId: string;
  productName: string;
  sku: string;
  unitShortName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  /** Stock units received. */
  quantity: number;
  /** Stock units already sent back. */
  returned: number;
  /** Stock units this batch still holds at the purchase's branch. */
  inStock: number;
  /** min(quantity − returned, inStock). */
  returnable: number;
  /** Poisha the line cost after its share of the discount. */
  net: number;
  batchId: string;
  batchUnitCost: number;
};

export type Returnable = {
  purchaseId: string;
  referenceNo: string;
  purchaseDate: string;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  lines: ReturnableLine[];
};

type Reader = Pick<Tx, "select">;

/** The lines of a received purchase with what can still go back. Reads through `db` or a tx. */
async function returnableLines(
  db: Reader,
  p: {
    id: string;
    branchId: string;
    discountAmount: number;
    taxRateBp: number;
    shippingAmount: number;
    roundOff: number;
  },
): Promise<ReturnableLine[]> {
  const lines = await db
    .select({
      purchaseLineId: purchaseLine.id,
      lineNo: purchaseLine.lineNo,
      productId: purchaseLine.productId,
      name: product.name,
      strength: product.strength,
      sku: product.sku,
      unitShortName: unit.shortName,
      lotNumber: purchaseLine.lotNumber,
      expiryDate: purchaseLine.expiryDate,
      quantity: purchaseLine.quantity,
      enteredQuantity: purchaseLine.enteredQuantity,
      packQuantity: purchaseLine.packQuantity,
      unitCost: purchaseLine.unitCost,
      batchId: purchaseLine.batchId,
      batchUnitCost: batch.unitCost,
      inStock:
        sql<number>`coalesce((select b.quantity from stock_balance b where b.batch_id = ${purchaseLine.batchId} and b.branch_id = ${p.branchId}), 0)`.mapWith(
          Number,
        ),
      returned:
        sql<number>`coalesce((select sum(r.quantity) from purchase_return_line r where r.purchase_line_id = ${purchaseLine.id}), 0)`.mapWith(
          Number,
        ),
    })
    .from(purchaseLine)
    .innerJoin(product, eq(product.id, purchaseLine.productId))
    .innerJoin(unit, eq(unit.id, product.unitId))
    .innerJoin(batch, eq(batch.id, purchaseLine.batchId))
    .where(eq(purchaseLine.purchaseId, p.id))
    .orderBy(asc(purchaseLine.lineNo));
  if (!lines.length) return [];
  // The stored discount, spread exactly as when the purchase was received.
  const totals = purchaseTotals(
    lines,
    { type: "fixed", value: p.discountAmount },
    storedCharges(p),
  );
  return lines.map(({ name, strength, enteredQuantity, packQuantity, unitCost, ...l }, i) => {
    void enteredQuantity;
    void packQuantity;
    void unitCost;
    const t = totals.lines[i]!;
    return {
      ...l,
      batchId: l.batchId!,
      productName: productLabel({ name, strength }),
      returnable: Math.max(0, Math.min(l.quantity - l.returned, l.inStock)),
      // With its share of the tax; the supplier does not give shipping back (D101).
      net: t.goodsNet,
    };
  });
}

/** What the return form shows for one purchase (purchases.view). */
export async function returnable(ctx: StaffContext, purchaseId: string): Promise<Returnable> {
  need(ctx, "purchases.view");
  const db = getDb();
  const [p] = await db
    .select({
      id: purchase.id,
      referenceNo: purchase.referenceNo,
      purchaseDate: purchase.purchaseDate,
      status: purchase.status,
      branchId: purchase.branchId,
      branchName: branch.name,
      supplierId: purchase.supplierId,
      supplierName,
      discountAmount: purchase.discountAmount,
      taxRateBp: purchase.taxRateBp,
      shippingAmount: purchase.shippingAmount,
      roundOff: purchase.roundOff,
    })
    .from(purchase)
    .innerJoin(branch, eq(branch.id, purchase.branchId))
    .innerJoin(contact, eq(contact.id, purchase.supplierId))
    .where(and(eq(purchase.id, purchaseId), eq(purchase.organizationId, ctx.organization.id)));
  if (!p || !ctx.branches.some((b) => b.id === p.branchId)) {
    throw new DomainError(404, "NOT_FOUND", "Purchase not found.");
  }
  if (p.status !== "received") throw notReceived();
  return {
    purchaseId: p.id,
    referenceNo: p.referenceNo,
    purchaseDate: p.purchaseDate,
    branchId: p.branchId,
    branchName: p.branchName,
    supplierId: p.supplierId,
    supplierName: p.supplierName,
    lines: await returnableLines(db, p),
  };
}

const notReceived = () =>
  new DomainError(
    409,
    "PURCHASE_NOT_RECEIVED",
    "Only a received purchase can be returned. An ordered purchase can be edited or deleted.",
  );

/** Next PR<year>/<number>; the sequence row serializes concurrent returns. */
async function nextReference(tx: Tx, org: string): Promise<string> {
  const year = Number(businessDate(new Date()).slice(0, 4));
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind: "purchase_return", year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return purchaseReturnReference(year, r!.n);
}

export type ReturnResult = { id: string; referenceNo: string; total: number };

/**
 * D01 §5.6 / D47: send goods of a received purchase back. The purchase row is locked while the
 * quantities are checked, so two returns can never take the same units; the stock leaves the
 * batches it arrived in, in the same transaction.
 */
export async function createReturn(
  ctx: StaffContext,
  input: PurchaseReturnInput,
  key: string,
): Promise<{ result: ReturnResult; replayed: boolean }> {
  need(ctx, "purchases.return");
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "purchase-return", key, input, async () => {
      const [p] = await tx
        .select()
        .from(purchase)
        .where(and(eq(purchase.id, input.purchaseId), eq(purchase.organizationId, org)))
        .for("update");
      if (!p || !ctx.branches.some((b) => b.id === p.branchId)) {
        throw invalid([
          { path: "purchaseId", message: "Choose a purchase of a location you work in" },
        ]);
      }
      if (p.status !== "received") throw notReceived();
      const issues: Issue[] = [];
      if (input.returnDate > businessDate(new Date())) {
        issues.push({ path: "returnDate", message: "The return date cannot be in the future" });
      } else if (input.returnDate < p.purchaseDate) {
        issues.push({
          path: "returnDate",
          message: "The return date cannot be before the purchase date",
        });
      }
      const available = new Map(
        (await returnableLines(tx, p)).map((l) => [l.purchaseLineId, l] as const),
      );
      const lines = input.lines.flatMap((l, i) => {
        const a = available.get(l.purchaseLineId);
        if (!a) {
          issues.push({
            path: `lines.${i}.purchaseLineId`,
            message: "This line is not part of the purchase",
          });
          return [];
        }
        const left = a.quantity - a.returned;
        if (l.quantity > left) {
          issues.push({
            path: `lines.${i}.quantity`,
            message:
              left > 0
                ? `Only ${left} ${a.unitShortName} of this line can still be returned`
                : "This line has been returned in full",
          });
          return [];
        }
        if (l.quantity > a.inStock) {
          issues.push({
            path: `lines.${i}.quantity`,
            message:
              a.inStock > 0
                ? `Only ${a.inStock} ${a.unitShortName} of this batch are in stock`
                : "Nothing of this batch is in stock",
          });
          return [];
        }
        return [
          {
            ...a,
            returning: l.quantity,
            amount: returnAmount(a.net, a.quantity, a.returned, l.quantity),
          },
        ];
      });
      if (issues.length) throw invalid(issues);
      const total = lines.reduce((n, l) => n + l.amount, 0);
      const referenceNo = await nextReference(tx, org);
      const [r] = await tx
        .insert(purchaseReturn)
        .values({
          organizationId: org,
          branchId: p.branchId,
          supplierId: p.supplierId,
          purchaseId: p.id,
          referenceNo,
          returnDate: input.returnDate,
          total,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning({ id: purchaseReturn.id });
      if (!r) throw new Error("Purchase return insert failed");
      await tx.insert(purchaseReturnLine).values(
        lines.map((l, i) => ({
          organizationId: org,
          returnId: r.id,
          lineNo: i + 1,
          purchaseLineId: l.purchaseLineId,
          productId: l.productId,
          batchId: l.batchId,
          quantity: l.returning,
          amount: l.amount,
        })),
      );
      await postStock(
        tx,
        ctx,
        lines.map((l) => ({
          branchId: p.branchId,
          productId: l.productId,
          batchId: l.batchId,
          type: "purchase_return" as const,
          quantity: -l.returning,
          unitCost: l.batchUnitCost,
          note: referenceNo,
        })),
      );
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: p.branchId,
        actorUserId: ctx.user.id,
        action: "purchase_return.created",
        entityType: "purchase_return",
        entityId: r.id,
        data: {
          referenceNo,
          purchaseId: p.id,
          purchaseReferenceNo: p.referenceNo,
          total,
          lines: lines.map((l) => ({
            batchId: l.batchId,
            quantity: l.returning,
            amount: l.amount,
          })),
        },
      });
      return { id: r.id, referenceNo, total };
    }),
  );
}

export type ReturnFigures = {
  /** Refunded or adjusted so far, poisha. */
  settled: number;
  /** Still owed by the supplier, poisha. */
  due: number;
  paymentStatus: ReturnPaymentStatus;
};
const figures = (total: number, settled: number): ReturnFigures => ({
  settled,
  due: total - settled,
  paymentStatus: returnPaymentStatus(total, settled),
});

export type ReturnRow = ReturnFigures & {
  id: string;
  referenceNo: string;
  /** ISO date. */
  returnDate: string;
  purchaseId: string;
  purchaseReferenceNo: string;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  total: number;
  addedBy: string | null;
  createdAt: string;
};

const rowSelection = {
  id: purchaseReturn.id,
  referenceNo: purchaseReturn.referenceNo,
  returnDate: purchaseReturn.returnDate,
  purchaseId: purchaseReturn.purchaseId,
  purchaseReferenceNo: purchase.referenceNo,
  branchId: purchaseReturn.branchId,
  branchName: branch.name,
  supplierId: purchaseReturn.supplierId,
  supplierName,
  total: purchaseReturn.total,
  settled: settledSql,
  addedBy: user.name,
  createdAt: purchaseReturn.createdAt,
};

/** V01 0:51 purchase return list. */
export async function listReturns(
  ctx: StaffContext,
  q: PurchaseReturnListQuery,
  opts: { all?: boolean } = {},
) {
  need(ctx, "purchases.view");
  const db = getDb();
  const where: SQL[] = [visible(ctx)];
  if (q.branch) where.push(eq(purchaseReturn.branchId, q.branch));
  if (q.supplier) where.push(eq(purchaseReturn.supplierId, q.supplier));
  if (q.purchase) where.push(eq(purchaseReturn.purchaseId, q.purchase));
  if (q.from) where.push(gte(purchaseReturn.returnDate, q.from));
  if (q.to) where.push(lte(purchaseReturn.returnDate, q.to));
  if (q.payment === "unpaid") where.push(sql`${settledSql} < "purchase_return"."total"`);
  if (q.payment === "paid") where.push(sql`${settledSql} >= "purchase_return"."total"`);
  if (q.payment === "due") {
    where.push(sql`${settledSql} <= 0 and "purchase_return"."total" > 0`);
  }
  if (q.payment === "partial") {
    where.push(sql`${settledSql} > 0 and ${settledSql} < "purchase_return"."total"`);
  }
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(purchaseReturn.referenceNo, like),
        ilike(purchase.referenceNo, like),
        ilike(contact.businessName, like),
        ilike(contact.firstName, like),
        ilike(contact.lastName, like),
        ilike(contact.code, like),
        ilike(purchaseReturn.note, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    date: purchaseReturn.returnDate,
    reference: sql`lower(${purchaseReturn.referenceNo})`,
    parent: sql`lower(${purchase.referenceNo})`,
    location: sql`lower(${branch.name})`,
    supplier: sql`lower(${supplierName})`,
    total: purchaseReturn.total,
    due: dueSql,
    added: purchaseReturn.createdAt,
  }[q.sort];
  const base = db
    .select(rowSelection)
    .from(purchaseReturn)
    .innerJoin(purchase, eq(purchase.id, purchaseReturn.purchaseId))
    .innerJoin(branch, eq(branch.id, purchaseReturn.branchId))
    .innerJoin(contact, eq(contact.id, purchaseReturn.supplierId))
    .leftJoin(user, eq(user.id, purchaseReturn.createdBy))
    .where(and(...where))
    .orderBy(dir(sortCol), dir(purchaseReturn.createdAt), asc(purchaseReturn.id));
  const rows = opts.all
    ? await base.limit(20000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [sum] = await db
    .select({
      n: count(),
      total: sql<string>`coalesce(sum(${purchaseReturn.total}), 0)::text`,
      due: sql<string>`coalesce(sum(${dueSql}), 0)::text`,
    })
    .from(purchaseReturn)
    .innerJoin(purchase, eq(purchase.id, purchaseReturn.purchaseId))
    .innerJoin(branch, eq(branch.id, purchaseReturn.branchId))
    .innerJoin(contact, eq(contact.id, purchaseReturn.supplierId))
    .where(and(...where));
  return {
    items: rows.map(({ settled, ...r }): ReturnRow => ({
      ...r,
      ...figures(r.total, settled),
      createdAt: r.createdAt.toISOString(),
    })),
    total: sum?.n ?? 0,
    /** Totals of every return that matches the filters (all pages), poisha. */
    grandTotal: Number(sum?.total ?? 0),
    dueTotal: Number(sum?.due ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

export type SettlementRow = {
  id: string;
  /** Poisha; negative for a reversal. */
  amount: number;
  method: LedgerMethod;
  paidOn: string;
  reference: string | null;
  note: string | null;
  reversesId: string | null;
  reversed: boolean;
  addedBy: string | null;
  createdAt: string;
};

export type PurchaseReturnView = ReturnRow & {
  supplierCode: string;
  supplierMobile: string | null;
  supplierAddress: string | null;
  note: string | null;
  /** What the parent purchase still owes: the most an adjustment can take. */
  purchaseDue: number;
  lines: {
    id: string;
    lineNo: number;
    productId: string;
    productName: string;
    sku: string;
    unitShortName: string;
    lotNumber: string | null;
    expiryDate: string | null;
    quantity: number;
    amount: number;
  }[];
  settlements: SettlementRow[];
};

export async function getReturn(ctx: StaffContext, id: string): Promise<PurchaseReturnView> {
  need(ctx, "purchases.view");
  const db = getDb();
  const [r] = await db
    .select({
      ...rowSelection,
      supplierCode: contact.code,
      supplierMobile: contact.mobile,
      supplierAddress: contact.address,
      note: purchaseReturn.note,
      purchaseTotal: purchase.total,
      purchasePaid:
        sql<number>`coalesce((select sum(sp.amount) from supplier_payment sp where sp.purchase_id = ${purchaseReturn.purchaseId}), 0)`.mapWith(
          Number,
        ),
    })
    .from(purchaseReturn)
    .innerJoin(purchase, eq(purchase.id, purchaseReturn.purchaseId))
    .innerJoin(branch, eq(branch.id, purchaseReturn.branchId))
    .innerJoin(contact, eq(contact.id, purchaseReturn.supplierId))
    .leftJoin(user, eq(user.id, purchaseReturn.createdBy))
    .where(and(eq(purchaseReturn.id, id), visible(ctx)));
  if (!r) throw notFound();
  const lines = await db
    .select({
      id: purchaseReturnLine.id,
      lineNo: purchaseReturnLine.lineNo,
      productId: purchaseReturnLine.productId,
      name: product.name,
      strength: product.strength,
      sku: product.sku,
      unitShortName: unit.shortName,
      lotNumber: batch.lotNumber,
      expiryDate: batch.expiryDate,
      quantity: purchaseReturnLine.quantity,
      amount: purchaseReturnLine.amount,
    })
    .from(purchaseReturnLine)
    .innerJoin(product, eq(product.id, purchaseReturnLine.productId))
    .innerJoin(unit, eq(unit.id, product.unitId))
    .innerJoin(batch, eq(batch.id, purchaseReturnLine.batchId))
    .where(eq(purchaseReturnLine.returnId, id))
    .orderBy(asc(purchaseReturnLine.lineNo));
  const settlements = await db
    .select({
      id: purchaseReturnSettlement.id,
      amount: purchaseReturnSettlement.amount,
      method: purchaseReturnSettlement.method,
      paidOn: purchaseReturnSettlement.paidOn,
      reference: purchaseReturnSettlement.reference,
      note: purchaseReturnSettlement.note,
      reversesId: purchaseReturnSettlement.reversesId,
      addedBy: user.name,
      createdAt: purchaseReturnSettlement.createdAt,
    })
    .from(purchaseReturnSettlement)
    .leftJoin(user, eq(user.id, purchaseReturnSettlement.createdBy))
    .where(eq(purchaseReturnSettlement.returnId, id))
    .orderBy(asc(purchaseReturnSettlement.createdAt), asc(purchaseReturnSettlement.id));
  const reversedIds = new Set(settlements.map((s) => s.reversesId).filter(Boolean));
  const { settled, purchaseTotal, purchasePaid, ...row } = r;
  return {
    ...row,
    ...figures(r.total, settled),
    createdAt: r.createdAt.toISOString(),
    purchaseDue: purchaseTotal - purchasePaid,
    lines: lines.map(({ name, strength, ...l }) => ({
      ...l,
      productName: productLabel({ name, strength }),
    })),
    settlements: settlements.map((s) => ({
      ...s,
      // Supplier rows are never "advance" (CHECK supplier_payment_method_supplier, 0017).
      method: s.method as LedgerMethod,
      reversed: reversedIds.has(s.id),
      createdAt: s.createdAt.toISOString(),
    })),
  };
}

/** The returns of one purchase, oldest first, for the purchase page. */
export async function returnsOfPurchase(ctx: StaffContext, purchaseId: string) {
  need(ctx, "purchases.view");
  const rows = await getDb()
    .select({
      id: purchaseReturn.id,
      referenceNo: purchaseReturn.referenceNo,
      returnDate: purchaseReturn.returnDate,
      total: purchaseReturn.total,
      settled: settledSql,
    })
    .from(purchaseReturn)
    .where(and(eq(purchaseReturn.purchaseId, purchaseId), visible(ctx)))
    .orderBy(asc(purchaseReturn.createdAt), asc(purchaseReturn.id));
  return rows.map(({ settled, ...r }) => ({ ...r, ...figures(r.total, settled) }));
}

/** What a supplier still owes for returned goods at the caller's branches, poisha. */
export async function supplierReturnDue(ctx: StaffContext, supplierId: string): Promise<number> {
  need(ctx, "purchases.view");
  const [r] = await getDb()
    .select({ due: sql<string>`coalesce(sum(${dueSql}), 0)::text` })
    .from(purchaseReturn)
    .where(and(eq(purchaseReturn.supplierId, supplierId), visible(ctx)));
  return Number(r?.due ?? 0);
}

async function settledOf(tx: Tx, returnId: string): Promise<number> {
  const [r] = await tx
    .select({ settled: sql<string>`coalesce(sum(${purchaseReturnSettlement.amount}), 0)::text` })
    .from(purchaseReturnSettlement)
    .where(eq(purchaseReturnSettlement.returnId, returnId));
  return Number(r?.settled ?? 0);
}

/**
 * The return and its parent purchase, the purchase row locked: every change to what a purchase
 * or one of its returns is owed waits on that one row.
 */
async function lockReturn(tx: Tx, ctx: StaffContext, returnId: string) {
  const [found] = await tx
    .select()
    .from(purchaseReturn)
    .where(
      and(eq(purchaseReturn.id, returnId), eq(purchaseReturn.organizationId, ctx.organization.id)),
    );
  if (!found) throw notFound();
  const p = await lockPurchase(tx, ctx, found.purchaseId).catch((err: unknown) => {
    throw err instanceof DomainError && err.status === 404 ? notFound() : err;
  });
  return { r: found, p };
}

export type SettlementResult = { id: string; returnId: string; amount: number; due: number };

/**
 * D49: settle a return. A refund is money received from the supplier. An adjustment sets the
 * amount against what the parent purchase still owes: it writes a `return_credit` payment on
 * the purchase and the settlement here, together or not at all.
 */
export async function settleReturn(
  ctx: StaffContext,
  returnId: string,
  input: ReturnSettlementInput,
  key: string,
): Promise<{ result: SettlementResult; replayed: boolean }> {
  need(ctx, "purchases.pay");
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "purchase-return-settlement", key, { returnId, input }, async () => {
      const { r, p } = await lockReturn(tx, ctx, returnId);
      if (input.paidOn > businessDate(new Date())) {
        throw invalid([{ path: "paidOn", message: "The date cannot be in the future" }]);
      }
      if (input.paidOn < r.returnDate) {
        throw invalid([{ path: "paidOn", message: "The date cannot be before the return date" }]);
      }
      const due = r.total - (await settledOf(tx, r.id));
      if (input.amount > due) {
        throw invalid([
          {
            path: "amount",
            message:
              due > 0
                ? `Only ${formatTaka(due)} is due on this return`
                : "This return is already settled",
          },
        ]);
      }
      let supplierPaymentId: string | null = null;
      if (input.kind === "adjustment") {
        const purchaseDue = p.total - (await paidOf(tx, p.id));
        if (input.amount > purchaseDue) {
          throw invalid([
            {
              path: "amount",
              message:
                purchaseDue > 0
                  ? `Only ${formatTaka(purchaseDue)} is due on purchase ${p.referenceNo}`
                  : `Nothing is due on purchase ${p.referenceNo}; record a refund instead`,
            },
          ]);
        }
        supplierPaymentId = (
          await recordPayment(tx, ctx, p, {
            amount: input.amount,
            method: "return_credit",
            paidOn: input.paidOn,
            reference: r.referenceNo,
            note: input.note,
          })
        ).id;
      }
      const [row] = await tx
        .insert(purchaseReturnSettlement)
        .values({
          organizationId: org,
          returnId: r.id,
          amount: input.amount,
          method: input.kind === "adjustment" ? "return_credit" : input.method!,
          paidOn: input.paidOn,
          reference: input.kind === "adjustment" ? p.referenceNo : input.reference,
          note: input.note,
          supplierPaymentId,
          createdBy: ctx.user.id,
        })
        .returning({ id: purchaseReturnSettlement.id });
      if (!row) throw new Error("Settlement insert failed");
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: r.branchId,
        actorUserId: ctx.user.id,
        action: "purchase_return.settled",
        entityType: "purchase_return",
        entityId: r.id,
        data: {
          settlementId: row.id,
          referenceNo: r.referenceNo,
          kind: input.kind,
          amount: input.amount,
          method: input.kind === "adjustment" ? "return_credit" : input.method,
          paidOn: input.paidOn,
          supplierPaymentId,
        },
      });
      return { id: row.id, returnId: r.id, amount: input.amount, due: due - input.amount };
    }),
  );
}

/** Undo a refund or an adjustment with an opposite row; an adjustment on both sides. */
export async function reverseSettlement(
  ctx: StaffContext,
  settlementId: string,
  reason: string,
): Promise<SettlementResult> {
  need(ctx, "purchases.pay");
  const org = ctx.organization.id;
  const missing = () => new DomainError(404, "NOT_FOUND", "Entry not found.");
  return getDb().transaction(async (tx) => {
    const [found] = await tx
      .select({ returnId: purchaseReturnSettlement.returnId })
      .from(purchaseReturnSettlement)
      .where(
        and(
          eq(purchaseReturnSettlement.id, settlementId),
          eq(purchaseReturnSettlement.organizationId, org),
        ),
      );
    if (!found) throw missing();
    const { r, p } = await lockReturn(tx, ctx, found.returnId).catch((err: unknown) => {
      throw err instanceof DomainError && err.status === 404 ? missing() : err;
    });
    const [original] = await tx
      .select()
      .from(purchaseReturnSettlement)
      .where(eq(purchaseReturnSettlement.id, settlementId));
    if (!original || original.amount < 0) {
      throw new DomainError(409, "NOT_REVERSIBLE", "A reversal cannot be reversed.");
    }
    const [already] = await tx
      .select({ id: purchaseReturnSettlement.id })
      .from(purchaseReturnSettlement)
      .where(eq(purchaseReturnSettlement.reversesId, settlementId));
    if (already) {
      throw new DomainError(409, "ALREADY_REVERSED", "This entry has already been reversed.");
    }
    const supplierPaymentId = original.supplierPaymentId
      ? (await reversePaymentRow(tx, ctx, p, original.supplierPaymentId, reason)).id
      : null;
    const [row] = await tx
      .insert(purchaseReturnSettlement)
      .values({
        organizationId: org,
        returnId: r.id,
        amount: -original.amount,
        method: original.method,
        paidOn: businessDate(new Date()),
        reference: original.reference,
        note: reason,
        reversesId: original.id,
        supplierPaymentId,
        createdBy: ctx.user.id,
      })
      .returning({ id: purchaseReturnSettlement.id });
    if (!row) throw new Error("Reversal insert failed");
    await tx.insert(auditEvent).values({
      organizationId: org,
      branchId: r.branchId,
      actorUserId: ctx.user.id,
      action: "purchase_return.settlement_reversed",
      entityType: "purchase_return",
      entityId: r.id,
      data: {
        settlementId: original.id,
        reversalId: row.id,
        referenceNo: r.referenceNo,
        amount: original.amount,
        reason,
      },
    });
    return {
      id: row.id,
      returnId: r.id,
      amount: -original.amount,
      due: r.total - (await settledOf(tx, r.id)),
    };
  });
}

/** Received purchases of one supplier that still have something to return, newest first. */
export async function purchasesToReturn(ctx: StaffContext, supplierId: string) {
  need(ctx, "purchases.view");
  const ids = ctx.branches.map((b) => b.id);
  if (!ids.length) return [];
  return getDb()
    .select({
      id: purchase.id,
      referenceNo: purchase.referenceNo,
      purchaseDate: purchase.purchaseDate,
      branchName: branch.name,
      total: purchase.total,
    })
    .from(purchase)
    .innerJoin(branch, eq(branch.id, purchase.branchId))
    .where(
      and(
        eq(purchase.organizationId, ctx.organization.id),
        eq(purchase.supplierId, supplierId),
        eq(purchase.status, "received"),
        inArray(purchase.branchId, ids),
        // Something of it is still on the shelf.
        sql`exists (select 1 from purchase_line pl join stock_balance b on b.batch_id = pl.batch_id and b.branch_id = "purchase"."branch_id" where pl.purchase_id = "purchase"."id" and b.quantity > 0)`,
      ),
    )
    .orderBy(desc(purchase.purchaseDate), desc(purchase.createdAt))
    .limit(100);
}
