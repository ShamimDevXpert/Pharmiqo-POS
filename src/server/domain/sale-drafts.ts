import "server-only";
import { and, desc, eq, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { draftReference } from "@/lib/sales";
import type { SaleDraftInput, SaleDraftKind, SaleDraftListQuery } from "@/lib/validation/sales";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  branch,
  cashRegister,
  contact,
  documentSequence,
  sale,
  saleDraft,
  user,
  type SaleDraftLine,
} from "@/server/db/schema";
import { chargeOptions } from "@/server/domain/charges";
import { DomainError } from "@/server/domain/errors";
import { posCustomers, posProducts, type PosCustomer, type PosProduct } from "@/server/domain/pos";
import { canChangePrice, canSell, canViewAllSales, checkCart } from "@/server/domain/sales";
import { idempotent, type Tx } from "@/server/domain/stock";

const forbidden = () => new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
const notFound = () => new DomainError(404, "DRAFT_NOT_FOUND", "Saved cart not found.");
const customerName = sql<string>`case when ${contact.kind} = 'business' and coalesce(${contact.businessName}, '') <> '' then ${contact.businessName} else concat_ws(' ', ${contact.prefix}, ${contact.firstName}, ${contact.middleName}, ${contact.lastName}) end`;
const agentSql = sql<
  string | null
>`(select concat_ws(' ', a.prefix, a.first_name, a.last_name) from commission_agent a where a.id = "sale_draft"."agent_id")`;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * D81 as a filter: one's own saved carts, and with `sales.view` everyone's at one's locations.
 */
function visible(ctx: StaffContext): SQL {
  const parts: SQL[] = [];
  if (canViewAllSales(ctx) && ctx.branches.length) {
    parts.push(
      inArray(
        saleDraft.branchId,
        ctx.branches.map((b) => b.id),
      ),
    );
  }
  if (canSell(ctx)) parts.push(eq(saleDraft.createdBy, ctx.user.id));
  const scope = parts.length ? or(...parts)! : sql`false`;
  return and(eq(saleDraft.organizationId, ctx.organization.id), scope)!;
}

const need = (ctx: StaffContext) => {
  if (!canSell(ctx) && !canViewAllSales(ctx)) throw forbidden();
};

async function nextRef(tx: Tx, org: string, kind: SaleDraftKind, today: string) {
  const year = Number(today.slice(0, 4));
  const [r] = await tx
    .insert(documentSequence)
    .values({ organizationId: org, kind: `sale_${kind}`, year, lastNumber: 1 })
    .onConflictDoUpdate({
      target: [documentSequence.organizationId, documentSequence.kind, documentSequence.year],
      set: { lastNumber: sql`${documentSequence.lastNumber} + 1` },
    })
    .returning({ n: documentSequence.lastNumber });
  return draftReference(kind, year, r!.n);
}

/** The location of the caller's open register: a saved cart belongs to it (D81). */
async function registerBranch(tx: Tx, ctx: StaffContext): Promise<string> {
  const [register] = await tx
    .select({ branchId: cashRegister.branchId })
    .from(cashRegister)
    .where(
      and(
        eq(cashRegister.organizationId, ctx.organization.id),
        eq(cashRegister.openedBy, ctx.user.id),
        eq(cashRegister.status, "open"),
      ),
    );
  if (!register) {
    throw new DomainError(409, "REGISTER_REQUIRED", "Open your cash register before selling.");
  }
  if (!ctx.branches.some((b) => b.id === register.branchId)) {
    throw new AuthError(
      403,
      "BRANCH_ACCESS",
      "You no longer work at the business location of your open register. Ask a manager to close it.",
    );
  }
  return register.branchId;
}

export type SaleDraftResult = {
  id: string;
  kind: SaleDraftKind;
  refNo: string;
  total: number;
  items: number;
  /** When an opened cart was saved as another kind, the number it had before (now deleted). */
  replaced: string | null;
};

/**
 * D79: save the cart as a draft, a quotation or a suspended sale; with `id`, save an opened one
 * again (D80). Checked like a sale (checkCart); takes no stock, money or invoice number.
 */
export async function saveDraft(
  ctx: StaffContext,
  input: SaleDraftInput,
  key: string,
  id: string | null,
): Promise<{ result: SaleDraftResult; replayed: boolean }> {
  if (!canSell(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "sale_draft", key, { id, input }, async () => {
      const branchId = await registerBranch(tx, ctx);
      const {
        customer,
        agent,
        lines: priced,
        totals,
        chargeValues,
      } = await checkCart(tx, ctx, input);
      const items = input.lines.reduce((a, l) => a + l.quantity, 0);
      const lines: SaleDraftLine[] = input.lines.map((l, i) => ({
        productId: l.productId,
        unitId: l.unitId === priced[i]!.product.unitId ? null : l.unitId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount,
        productName: priced[i]!.product.name,
        unitName: priced[i]!.unitName,
        packQuantity: priced[i]!.packQuantity,
        price: priced[i]!.unitPrice,
        discountAmount: totals.lines[i]!.discountAmount,
        lineTotal: totals.lines[i]!.lineTotal,
      }));
      const values = {
        customerId: customer.id,
        agentId: agent?.id ?? null,
        lines,
        discountType: input.discount.type,
        discountValue: input.discount.value,
        ...chargeValues,
        items,
        total: totals.total,
        note: input.note,
        staffNote: input.staffNote,
      };

      let previous: { id: string; refNo: string; kind: SaleDraftKind } | null = null;
      if (id) {
        const [found] = await tx
          .select({
            id: saleDraft.id,
            refNo: saleDraft.refNo,
            kind: saleDraft.kind,
            status: saleDraft.status,
            branchId: saleDraft.branchId,
            createdBy: saleDraft.createdBy,
          })
          .from(saleDraft)
          .where(and(eq(saleDraft.organizationId, org), eq(saleDraft.id, id)))
          .for("update");
        if (!found || found.createdBy !== ctx.user.id) throw notFound();
        if (found.status !== "open") {
          throw new DomainError(409, "DRAFT_SOLD", `${found.refNo} has already been sold.`);
        }
        if (found.branchId !== branchId) {
          throw new DomainError(
            409,
            "DRAFT_OTHER_BRANCH",
            `${found.refNo} belongs to another business location.`,
          );
        }
        previous = found;
      }

      let row: { id: string; refNo: string };
      let replaced: string | null = null;
      if (previous && previous.kind === input.kind) {
        await tx.update(saleDraft).set(values).where(eq(saleDraft.id, previous.id));
        row = previous;
      } else {
        // A new number of the new kind; the opened cart it came from goes.
        const refNo = await nextRef(tx, org, input.kind, businessDate(new Date()));
        const [created] = await tx
          .insert(saleDraft)
          .values({
            organizationId: org,
            branchId,
            kind: input.kind,
            refNo,
            createdBy: ctx.user.id,
            ...values,
          })
          .returning({ id: saleDraft.id, refNo: saleDraft.refNo });
        row = created!;
        if (previous) {
          await tx.delete(saleDraft).where(eq(saleDraft.id, previous.id));
          replaced = previous.refNo;
        }
      }
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId,
        actorUserId: ctx.user.id,
        action: "sale_draft.saved",
        entityType: "sale_draft",
        entityId: row.id,
        data: { refNo: row.refNo, kind: input.kind, total: totals.total, items, replaced },
      });
      return {
        id: row.id,
        kind: input.kind,
        refNo: row.refNo,
        total: totals.total,
        items,
        replaced,
      };
    }),
  );
}

/**
 * D80/D81: delete an unsold saved cart: one's own, or with `sales.view` anyone's at one's
 * locations. A sold one is part of its sale and stays.
 */
export async function deleteDraft(ctx: StaffContext, id: string): Promise<{ refNo: string }> {
  need(ctx);
  return getDb().transaction(async (tx) => {
    const [found] = await tx
      .select({
        id: saleDraft.id,
        refNo: saleDraft.refNo,
        kind: saleDraft.kind,
        status: saleDraft.status,
        branchId: saleDraft.branchId,
        createdBy: saleDraft.createdBy,
      })
      .from(saleDraft)
      .where(and(eq(saleDraft.id, id), visible(ctx)))
      .for("update");
    if (!found) throw notFound();
    if (found.status !== "open") {
      throw new DomainError(
        409,
        "DRAFT_SOLD",
        `${found.refNo} has been sold and is kept with its sale.`,
      );
    }
    await tx.delete(saleDraft).where(eq(saleDraft.id, found.id));
    await tx.insert(auditEvent).values({
      organizationId: ctx.organization.id,
      branchId: found.branchId,
      actorUserId: ctx.user.id,
      action: "sale_draft.deleted",
      entityType: "sale_draft",
      entityId: found.id,
      data: { refNo: found.refNo, kind: found.kind, createdBy: found.createdBy },
    });
    return { refNo: found.refNo };
  });
}

export type SaleDraftRow = {
  id: string;
  kind: SaleDraftKind;
  refNo: string;
  status: "open" | "sold";
  createdAt: string;
  updatedAt: string;
  branchName: string;
  customerName: string;
  customerMobile: string | null;
  items: number;
  total: number;
  createdByName: string;
  /** The caller saved it: only then can it be opened in their POS (D81). */
  mine: boolean;
  agentName: string | null;
  note: string | null;
  staffNote: string | null;
  saleId: string | null;
  invoiceNo: string | null;
};

function rowSelect(ctx: StaffContext) {
  return {
    id: saleDraft.id,
    kind: saleDraft.kind,
    refNo: saleDraft.refNo,
    status: saleDraft.status,
    createdAt: sql<string>`to_char(${saleDraft.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    updatedAt: sql<string>`to_char(${saleDraft.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    branchName: branch.name,
    customerName,
    customerMobile: contact.mobile,
    items: saleDraft.items,
    total: saleDraft.total,
    createdByName: user.name,
    mine: sql<boolean>`${saleDraft.createdBy} = ${ctx.user.id}`,
    agentName: agentSql,
    note: saleDraft.note,
    staffNote: saleDraft.staffNote,
    saleId: saleDraft.saleId,
    invoiceNo: sql<
      string | null
    >`(select s.invoice_no from sale s where s.id = "sale_draft"."sale_id")`,
  };
}

function baseQuery(ctx: StaffContext) {
  return getDb()
    .select(rowSelect(ctx))
    .from(saleDraft)
    .innerJoin(branch, eq(branch.id, saleDraft.branchId))
    .innerJoin(contact, eq(contact.id, saleDraft.customerId))
    .innerJoin(user, eq(user.id, saleDraft.createdBy));
}

/** Dhaka midnight of a business date, as an instant. */
const dhakaStart = (date: string) => sql`(${date}::date::timestamp at time zone 'Asia/Dhaka')`;

/** D82: the Drafts or Quotations list (also used for suspended sales). */
export async function listDrafts(
  ctx: StaffContext,
  kind: SaleDraftKind,
  q: SaleDraftListQuery,
  opts: { all?: boolean } = {},
): Promise<{ items: SaleDraftRow[]; total: number; page: number; pageSize: number }> {
  need(ctx);
  const where: SQL[] = [visible(ctx), eq(saleDraft.kind, kind)];
  if (q.branch) where.push(eq(saleDraft.branchId, q.branch));
  if (q.customer) where.push(eq(saleDraft.customerId, q.customer));
  if (q.seller) where.push(eq(saleDraft.createdBy, q.seller));
  if (q.status !== "all") where.push(eq(saleDraft.status, q.status));
  if (q.from) where.push(gte(saleDraft.createdAt, dhakaStart(q.from)));
  if (q.to) where.push(sql`${saleDraft.createdAt} < ${dhakaStart(q.to)} + interval '1 day'`);
  for (const word of q.q.split(/\s+/).filter(Boolean).slice(0, 6)) {
    const like = `%${escapeLike(word)}%`;
    where.push(
      or(
        ilike(saleDraft.refNo, like),
        ilike(contact.firstName, like),
        ilike(contact.lastName, like),
        ilike(contact.businessName, like),
        ilike(contact.code, like),
        ilike(contact.mobile, like),
        ilike(saleDraft.note, like),
        ilike(saleDraft.staffNote, like),
      )!,
    );
  }
  const filter = and(...where)!;
  const [{ n }] = (await getDb()
    .select({ n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(saleDraft)
    .innerJoin(contact, eq(contact.id, saleDraft.customerId))
    .where(filter)) as [{ n: number }];
  let query = baseQuery(ctx)
    .where(filter)
    .orderBy(desc(saleDraft.createdAt), desc(saleDraft.id))
    .$dynamic();
  if (!opts.all) query = query.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const items = await query;
  return { items, total: n, page: q.page, pageSize: q.pageSize };
}

/** The filter choices of the Drafts and Quotations lists. */
export async function draftFilterOptions(ctx: StaffContext, kind: SaleDraftKind) {
  need(ctx);
  const db = getDb();
  const filter = and(visible(ctx), eq(saleDraft.kind, kind))!;
  const [customers, sellers] = await Promise.all([
    db
      .selectDistinct({ id: contact.id, name: customerName })
      .from(saleDraft)
      .innerJoin(contact, eq(contact.id, saleDraft.customerId))
      .where(filter)
      .orderBy(customerName),
    db
      .selectDistinct({ id: user.id, name: user.name })
      .from(saleDraft)
      .innerJoin(user, eq(user.id, saleDraft.createdBy))
      .where(filter)
      .orderBy(user.name),
  ]);
  return { branches: ctx.branches.map((b) => ({ id: b.id, name: b.name })), customers, sellers };
}

export type SaleDraftView = SaleDraftRow & {
  branchId: string;
  branchNameBn: string | null;
  branchAddress: string | null;
  branchPhone: string | null;
  organizationName: string;
  organizationNameBn: string | null;
  customerCode: string;
  discountType: "none" | "fixed" | "percent";
  discountValue: number;
  taxName: string | null;
  taxRateBp: number;
  taxAmount: number;
  shippingAmount: number;
  shippingNote: string | null;
  roundOff: number;
  /** The lines as saved (D83). */
  lines: SaleDraftLine[];
};

/** A saved cart with its lines, for its page and its printout (D83). */
export async function getDraft(ctx: StaffContext, id: string): Promise<SaleDraftView> {
  need(ctx);
  const db = getDb();
  const [row] = await db
    .select({
      ...rowSelect(ctx),
      branchId: saleDraft.branchId,
      branchNameBn: branch.nameBn,
      branchAddress: branch.address,
      branchPhone: branch.phone,
      customerCode: contact.code,
      discountType: saleDraft.discountType,
      discountValue: saleDraft.discountValue,
      taxName: saleDraft.taxName,
      taxRateBp: saleDraft.taxRateBp,
      taxAmount: saleDraft.taxAmount,
      shippingAmount: saleDraft.shippingAmount,
      shippingNote: saleDraft.shippingNote,
      roundOff: saleDraft.roundOff,
      lines: saleDraft.lines,
    })
    .from(saleDraft)
    .innerJoin(branch, eq(branch.id, saleDraft.branchId))
    .innerJoin(contact, eq(contact.id, saleDraft.customerId))
    .innerJoin(user, eq(user.id, saleDraft.createdBy))
    .where(and(eq(saleDraft.id, id), visible(ctx)));
  if (!row) throw notFound();
  return {
    ...row,
    organizationName: ctx.organization.name,
    organizationNameBn: ctx.organization.nameBn,
  };
}

export type DraftCart = {
  draft: Pick<SaleDraftRow, "id" | "kind" | "refNo" | "total" | "note" | "staffNote"> & {
    agentId: string | null;
    discountType: "none" | "fixed" | "percent";
    discountValue: number;
    /** Absent when the tax is not this user's to choose: the default applies (D100). */
    taxRateId?: string | null;
    shippingAmount: number;
    shippingNote: string | null;
    lines: Pick<SaleDraftLine, "productId" | "unitId" | "quantity" | "unitPrice" | "discount">[];
  };
  customer: PosCustomer | null;
  products: PosProduct[];
};

/**
 * D80: a saved cart to open in the caller's POS: only one's own, unsold, at the location of
 * one's open register; with the customer and the products as they are now.
 */
export async function draftCart(ctx: StaffContext, id: string): Promise<DraftCart> {
  if (!canSell(ctx)) throw forbidden();
  const db = getDb();
  const [found] = await db
    .select({
      id: saleDraft.id,
      kind: saleDraft.kind,
      refNo: saleDraft.refNo,
      status: saleDraft.status,
      branchId: saleDraft.branchId,
      createdBy: saleDraft.createdBy,
      customerId: saleDraft.customerId,
      agentId: saleDraft.agentId,
      lines: saleDraft.lines,
      discountType: saleDraft.discountType,
      discountValue: saleDraft.discountValue,
      taxRateId: saleDraft.taxRateId,
      shippingAmount: saleDraft.shippingAmount,
      shippingNote: saleDraft.shippingNote,
      total: saleDraft.total,
      note: saleDraft.note,
      staffNote: saleDraft.staffNote,
    })
    .from(saleDraft)
    .where(and(eq(saleDraft.organizationId, ctx.organization.id), eq(saleDraft.id, id)));
  if (!found || found.createdBy !== ctx.user.id) throw notFound();
  if (found.status !== "open") {
    throw new DomainError(409, "DRAFT_SOLD", `${found.refNo} has already been sold.`);
  }
  const branchId = await db.transaction((tx) => registerBranch(tx, ctx));
  if (found.branchId !== branchId) {
    throw new DomainError(
      409,
      "DRAFT_OTHER_BRANCH",
      `${found.refNo} belongs to another business location.`,
    );
  }
  const ids = [...new Set(found.lines.map((l) => l.productId))];
  const [customers, products] = await Promise.all([
    posCustomers(ctx, { q: "", limit: 1 }, found.customerId),
    posProducts(ctx, { q: "", category: null, brand: null, limit: 1 }, ids),
  ]);
  const { branchId: _b, createdBy: _c, customerId: _cu, status: _s, taxRateId, ...rest } = found;
  // A tax taken out of use since falls back to the default, like a price changed since.
  const { taxRates } = await chargeOptions(db, ctx.organization.id);
  const keepTax =
    canChangePrice(ctx) && (taxRateId === null || taxRates.some((x) => x.id === taxRateId));
  const draft = keepTax ? { ...rest, taxRateId } : rest;
  void _b;
  void _c;
  void _cu;
  void _s;
  return { draft, customer: customers.items[0] ?? null, products: products.items };
}

export type RecentTransactions = {
  sales: { id: string; invoiceNo: string; soldAt: string; customerName: string; total: number }[];
  quotations: SaleDraftRow[];
  drafts: SaleDraftRow[];
};

/** D82: the caller's last 10 of each at the location of their open register. */
export async function recentTransactions(ctx: StaffContext): Promise<RecentTransactions> {
  if (!canSell(ctx)) throw forbidden();
  const db = getDb();
  const branchId = await db.transaction((tx) => registerBranch(tx, ctx));
  const mine = (kind: SaleDraftKind) =>
    baseQuery(ctx)
      .where(
        and(
          eq(saleDraft.organizationId, ctx.organization.id),
          eq(saleDraft.createdBy, ctx.user.id),
          eq(saleDraft.branchId, branchId),
          eq(saleDraft.kind, kind),
          eq(saleDraft.status, "open"),
        ),
      )
      .orderBy(desc(saleDraft.updatedAt), desc(saleDraft.id))
      .limit(10);
  const [sales, quotations, drafts] = await Promise.all([
    db
      .select({
        id: sale.id,
        invoiceNo: sale.invoiceNo,
        soldAt: sql<string>`to_char(${sale.soldAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
        customerName,
        total: sale.total,
      })
      .from(sale)
      .innerJoin(contact, eq(contact.id, sale.customerId))
      .where(
        and(
          eq(sale.organizationId, ctx.organization.id),
          eq(sale.soldBy, ctx.user.id),
          eq(sale.branchId, branchId),
        ),
      )
      .orderBy(desc(sale.soldAt), desc(sale.id))
      .limit(10),
    mine("quotation"),
    mine("draft"),
  ]);
  return { sales, quotations, drafts };
}

/** D82: the caller's unsold suspended sales at the location of their open register. */
export async function suspendedSales(ctx: StaffContext): Promise<SaleDraftRow[]> {
  if (!canSell(ctx)) throw forbidden();
  const db = getDb();
  const branchId = await db.transaction((tx) => registerBranch(tx, ctx));
  return baseQuery(ctx)
    .where(
      and(
        eq(saleDraft.organizationId, ctx.organization.id),
        eq(saleDraft.createdBy, ctx.user.id),
        eq(saleDraft.branchId, branchId),
        eq(saleDraft.kind, "suspended"),
        eq(saleDraft.status, "open"),
      ),
    )
    .orderBy(desc(saleDraft.updatedAt), desc(saleDraft.id))
    .limit(50);
}
