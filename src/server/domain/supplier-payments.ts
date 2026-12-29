import "server-only";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import { dueDate, paymentStatus, type LedgerMethod, type PaymentStatus } from "@/lib/payments";
import type { SupplierPaymentInput } from "@/lib/validation/payments";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  cashRegister,
  contact,
  openingBalance,
  purchase,
  supplierPayment,
  user,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { holdOwnRegister } from "@/server/domain/registers";
import { idempotent, type Tx } from "@/server/domain/stock";

export const canPaySuppliers = (ctx: StaffContext) => ctx.permissions.has("purchases.pay");

function need(ctx: StaffContext, permission: "purchases.view" | "purchases.pay") {
  if (!ctx.permissions.has(permission)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}

const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/**
 * Paid so far on the purchase of the surrounding query, poisha. The table names are written
 * out so that it means the same in a query with and without joins.
 */
export const paidSql =
  sql<number>`coalesce((select sum(sp.amount) from supplier_payment sp where sp.purchase_id = "purchase"."id"), 0)`.mapWith(
    Number,
  );

/** Due date of the purchase of the surrounding query; null without a pay term. */
export const dueDateSql = sql<
  string | null
>`(case "purchase"."pay_term_unit" when 'days' then "purchase"."purchase_date" + "purchase"."pay_term_value" when 'months' then ("purchase"."purchase_date" + make_interval(months => "purchase"."pay_term_value"))::date end)`;

export type PaymentFigures = {
  paid: number;
  due: number;
  /** ISO date; null without a pay term. */
  dueDate: string | null;
  paymentStatus: PaymentStatus;
};

/** Paid, due and status of a purchase from its stored figures and what was paid. */
export function figures(p: {
  status: "ordered" | "received";
  purchaseDate: string;
  payTermValue: number | null;
  payTermUnit: "days" | "months" | null;
  total: number;
  paid: number;
}): PaymentFigures {
  const due = dueDate(p.purchaseDate, p.payTermValue, p.payTermUnit);
  return {
    paid: p.paid,
    due: p.status === "received" ? p.total - p.paid : 0,
    dueDate: due,
    paymentStatus: paymentStatus({
      status: p.status,
      total: p.total,
      paid: p.paid,
      dueDate: due,
      today: businessDate(new Date()),
    }),
  };
}

export type LockedPurchase = {
  id: string;
  branchId: string;
  supplierId: string;
  referenceNo: string;
  status: "ordered" | "received";
  total: number;
};

export async function paidOf(tx: Tx, purchaseId: string): Promise<number> {
  const [r] = await tx
    .select({ paid: sql<string>`coalesce(sum(${supplierPayment.amount}), 0)::text` })
    .from(supplierPayment)
    .where(eq(supplierPayment.purchaseId, purchaseId));
  return Number(r?.paid ?? 0);
}

/** What a payment is written with; the purchase form's own payment has no drawer (D112). */
type PaymentValues = Omit<SupplierPaymentInput, "method" | "fromRegister"> & {
  method: LedgerMethod;
};
/** Rows made by one action, and the cash register the money came from (null = not a drawer). */
type PaymentSource = { groupId?: string | null; registerId?: string | null };

type PaymentTarget = { branchId: string; supplierId: string; referenceNo: string } & (
  { purchaseId: string; openingBalanceId: null } | { purchaseId: null; openingBalanceId: string }
);

function assertPaidOn(paidOn: string) {
  if (paidOn > businessDate(new Date())) {
    throw invalid("paidOn", "The payment date cannot be in the future");
  }
}

/** The payment row and its activity entry, for a purchase or an opening balance. */
async function writePayment(
  tx: Tx,
  ctx: StaffContext,
  target: PaymentTarget,
  input: PaymentValues,
  source: PaymentSource,
): Promise<string> {
  const [row] = await tx
    .insert(supplierPayment)
    .values({
      organizationId: ctx.organization.id,
      branchId: target.branchId,
      supplierId: target.supplierId,
      purchaseId: target.purchaseId,
      openingBalanceId: target.openingBalanceId,
      registerId: source.registerId ?? null,
      amount: input.amount,
      method: input.method,
      paidOn: input.paidOn,
      reference: input.reference,
      note: input.note,
      groupId: source.groupId ?? null,
      createdBy: ctx.user.id,
    })
    .returning({ id: supplierPayment.id });
  if (!row) throw new Error("Payment insert failed");
  await tx.insert(auditEvent).values({
    organizationId: ctx.organization.id,
    branchId: target.branchId,
    actorUserId: ctx.user.id,
    action: "supplier_payment.recorded",
    entityType: target.purchaseId ? "purchase" : "opening_balance",
    entityId: target.purchaseId ?? target.openingBalanceId,
    data: {
      paymentId: row.id,
      referenceNo: target.referenceNo,
      amount: input.amount,
      method: input.method,
      paidOn: input.paidOn,
      ...(source.registerId ? { registerId: source.registerId } : {}),
    },
  });
  return row.id;
}

/**
 * Write one payment for a purchase whose row the caller holds locked: the lock is what stops
 * two payments from overpaying together. Returns what is still due afterwards.
 */
export async function recordPayment(
  tx: Tx,
  ctx: StaffContext,
  p: LockedPurchase,
  input: PaymentValues,
  source: PaymentSource = {},
): Promise<{ id: string; due: number }> {
  if (p.status !== "received") {
    throw new DomainError(
      409,
      "PURCHASE_NOT_RECEIVED",
      "Receive the purchase before recording a payment for it.",
    );
  }
  assertPaidOn(input.paidOn);
  const due = p.total - (await paidOf(tx, p.id));
  if (input.amount > due) {
    throw invalid(
      "amount",
      due > 0 ? `Only ${formatTaka(due)} is due` : "This purchase is already paid",
    );
  }
  const target = {
    branchId: p.branchId,
    supplierId: p.supplierId,
    referenceNo: p.referenceNo,
    purchaseId: p.id,
    openingBalanceId: null,
  };
  const id = await writePayment(tx, ctx, target, input, source);
  return { id, due: due - input.amount };
}

/** The purchase row, locked for this transaction; 404 outside the caller's branches. */
export async function lockPurchase(tx: Tx, ctx: StaffContext, id: string): Promise<LockedPurchase> {
  const [p] = await tx
    .select({
      id: purchase.id,
      branchId: purchase.branchId,
      supplierId: purchase.supplierId,
      referenceNo: purchase.referenceNo,
      status: purchase.status,
      total: purchase.total,
    })
    .from(purchase)
    .where(and(eq(purchase.id, id), eq(purchase.organizationId, ctx.organization.id)))
    .for("update");
  if (!p || !ctx.branches.some((b) => b.id === p.branchId)) {
    throw new DomainError(404, "NOT_FOUND", "Purchase not found.");
  }
  return p;
}

/** What is left to pay of a supplier's opening balance: less its reversal and its payments. */
const openingLeftSql =
  sql<number>`(${openingBalance.amount} + coalesce((select sum(r.amount) from opening_balance r where r.reverses_id = "opening_balance"."id"), 0) - coalesce((select sum(p.amount) from supplier_payment p where p.opening_balance_id = "opening_balance"."id"), 0))::bigint`.mapWith(
    Number,
  );

/** D110: the supplier's standing opening balances at the caller's branches. */
const openingsOf = (ctx: StaffContext, supplierIds: string[]) => {
  const ids = ctx.branches.map((b) => b.id);
  return and(
    eq(openingBalance.organizationId, ctx.organization.id),
    inArray(openingBalance.contactId, supplierIds),
    eq(openingBalance.side, "supplier_due"),
    isNull(openingBalance.reversesId),
    ids.length ? inArray(openingBalance.branchId, ids) : sql`false`,
  );
};

type LockedOpening = { id: string; branchId: string; supplierId: string; referenceNo: string };

/**
 * D110: write one payment for an opening balance whose row the caller holds locked, up to what
 * is left of it.
 */
async function recordOpeningPayment(
  tx: Tx,
  ctx: StaffContext,
  o: LockedOpening,
  input: PaymentValues,
  source: PaymentSource,
) {
  assertPaidOn(input.paidOn);
  const target = {
    branchId: o.branchId,
    supplierId: o.supplierId,
    referenceNo: o.referenceNo,
    purchaseId: null,
    openingBalanceId: o.id,
  };
  return writePayment(tx, ctx, target, input, source);
}

/**
 * D112: the caller's open register when the money is taken from it, else null. The payment is
 * then dated today: the drawer cannot pay on another day.
 */
async function drawer(tx: Tx, ctx: StaffContext, input: SupplierPaymentInput) {
  if (!input.fromRegister) return null;
  if (input.paidOn !== businessDate(new Date())) {
    throw invalid("paidOn", "Money from your cash register is paid today");
  }
  const register = await holdOwnRegister(tx, ctx, {
    before: "paying a supplier from it",
    payOut: { method: input.method, amount: input.amount },
  });
  return register.id;
}

export type PaymentResult = {
  id: string;
  /** Null for a payment of an opening balance. */
  purchaseId: string | null;
  amount: number;
  due: number;
};

/** D01 §5.3 add a payment to a purchase. */
export async function payPurchase(
  ctx: StaffContext,
  purchaseId: string,
  input: SupplierPaymentInput,
  key: string,
): Promise<{ result: PaymentResult; replayed: boolean }> {
  need(ctx, "purchases.pay");
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "supplier-payment", key, { purchaseId, input }, async () => {
      const registerId = await drawer(tx, ctx, input);
      const p = await lockPurchase(tx, ctx, purchaseId);
      const { id, due } = await recordPayment(tx, ctx, p, input, { registerId });
      return { id, purchaseId, amount: input.amount, due };
    }),
  );
}

/**
 * Write the opposite of one payment of a purchase or opening balance whose row the caller holds
 * locked. Once per payment; a reversal itself cannot be reversed. Money that came from a cash
 * register goes back into it while that register is still open (D112).
 */
export async function reversePaymentRow(
  tx: Tx,
  ctx: StaffContext,
  p: { referenceNo: string },
  paymentId: string,
  reason: string,
): Promise<{ id: string; amount: number }> {
  const org = ctx.organization.id;
  const [original] = await tx
    .select()
    .from(supplierPayment)
    .where(eq(supplierPayment.id, paymentId));
  if (!original || original.amount < 0) {
    throw new DomainError(409, "NOT_REVERSIBLE", "A reversal cannot be reversed.");
  }
  const [already] = await tx
    .select({ id: supplierPayment.id })
    .from(supplierPayment)
    .where(eq(supplierPayment.reversesId, paymentId));
  if (already) {
    throw new DomainError(409, "ALREADY_REVERSED", "This payment has already been reversed.");
  }
  // Held against closing, so that the money is in the drawer count or clearly outside it.
  const [open] = original.registerId
    ? await tx
        .select({ id: cashRegister.id })
        .from(cashRegister)
        .where(and(eq(cashRegister.id, original.registerId), eq(cashRegister.status, "open")))
        .for("share")
    : [];
  const [row] = await tx
    .insert(supplierPayment)
    .values({
      organizationId: org,
      branchId: original.branchId,
      supplierId: original.supplierId,
      purchaseId: original.purchaseId,
      openingBalanceId: original.openingBalanceId,
      registerId: open?.id ?? null,
      amount: -original.amount,
      method: original.method,
      paidOn: businessDate(new Date()),
      reference: original.reference,
      note: reason,
      reversesId: original.id,
      createdBy: ctx.user.id,
    })
    .returning({ id: supplierPayment.id });
  if (!row) throw new Error("Reversal insert failed");
  await tx.insert(auditEvent).values({
    organizationId: org,
    branchId: original.branchId,
    actorUserId: ctx.user.id,
    action: "supplier_payment.reversed",
    entityType: original.purchaseId ? "purchase" : "opening_balance",
    entityId: original.purchaseId ?? original.openingBalanceId!,
    data: {
      paymentId: original.id,
      reversalId: row.id,
      referenceNo: p.referenceNo,
      amount: original.amount,
      ...(open ? { registerId: open.id } : {}),
      reason,
    },
  });
  return { id: row.id, amount: -original.amount };
}

/** D43: undo a payment with an opposite row that points at it. Once per payment. */
export async function reversePayment(
  ctx: StaffContext,
  paymentId: string,
  reason: string,
): Promise<PaymentResult> {
  need(ctx, "purchases.pay");
  const org = ctx.organization.id;
  const missing = () => new DomainError(404, "NOT_FOUND", "Payment not found.");
  return getDb().transaction(async (tx) => {
    const [found] = await tx
      .select({
        purchaseId: supplierPayment.purchaseId,
        openingBalanceId: supplierPayment.openingBalanceId,
        registerId: supplierPayment.registerId,
        method: supplierPayment.method,
      })
      .from(supplierPayment)
      .where(and(eq(supplierPayment.id, paymentId), eq(supplierPayment.organizationId, org)));
    if (!found) throw missing();
    // The register first, as when paying, so that the two cannot wait for each other.
    if (found.registerId) {
      await tx
        .select({ id: cashRegister.id })
        .from(cashRegister)
        .where(eq(cashRegister.id, found.registerId))
        .for("share");
    }
    if (found.openingBalanceId) {
      const o = await lockOpening(tx, ctx, found.openingBalanceId);
      if (!o) throw missing();
      const { id, amount } = await reversePaymentRow(tx, ctx, o, paymentId, reason);
      const [left] = await tx
        .select({ due: openingLeftSql })
        .from(openingBalance)
        .where(eq(openingBalance.id, o.id));
      return { id, purchaseId: null, amount, due: left!.due };
    }
    // The purchase row serializes everything that changes what is paid on it.
    const p = await lockPurchase(tx, ctx, found.purchaseId!).catch((err: unknown) => {
      throw err instanceof DomainError && err.status === 404 ? missing() : err;
    });
    if (found.method === "return_credit") {
      throw new DomainError(
        409,
        "RETURN_CREDIT",
        "This entry came from a purchase return. Reverse it on the purchase return.",
      );
    }
    const { id, amount } = await reversePaymentRow(tx, ctx, p, paymentId, reason);
    return { id, purchaseId: p.id, amount, due: p.total - (await paidOf(tx, p.id)) };
  });
}

/** An opening balance of a supplier, locked for this transaction; null outside one's branches. */
async function lockOpening(tx: Tx, ctx: StaffContext, id: string): Promise<LockedOpening | null> {
  const [o] = await tx
    .select({
      id: openingBalance.id,
      branchId: openingBalance.branchId,
      supplierId: openingBalance.contactId,
      referenceNo: openingBalance.refNo,
    })
    .from(openingBalance)
    .where(and(eq(openingBalance.id, id), eq(openingBalance.organizationId, ctx.organization.id)))
    .for("update");
  return o && ctx.branches.some((b) => b.id === o.branchId) ? o : null;
}

export type PaymentRow = {
  id: string;
  /** Poisha; negative for a reversal. */
  amount: number;
  method: LedgerMethod;
  paidOn: string;
  reference: string | null;
  note: string | null;
  /** The payment this row reverses. */
  reversesId: string | null;
  /** True for a payment that a later row has reversed. */
  reversed: boolean;
  addedBy: string | null;
  createdAt: string;
};

export type PurchasePayments = PaymentFigures & {
  purchaseId: string;
  total: number;
  payments: PaymentRow[];
};

/** Payments of one purchase, oldest first, with what is paid and due. */
export async function purchasePayments(
  ctx: StaffContext,
  purchaseId: string,
): Promise<PurchasePayments> {
  need(ctx, "purchases.view");
  const db = getDb();
  const [p] = await db
    .select({
      id: purchase.id,
      branchId: purchase.branchId,
      status: purchase.status,
      purchaseDate: purchase.purchaseDate,
      payTermValue: purchase.payTermValue,
      payTermUnit: purchase.payTermUnit,
      total: purchase.total,
    })
    .from(purchase)
    .where(and(eq(purchase.id, purchaseId), eq(purchase.organizationId, ctx.organization.id)));
  if (!p || !ctx.branches.some((b) => b.id === p.branchId)) {
    throw new DomainError(404, "NOT_FOUND", "Purchase not found.");
  }
  const rows = await db
    .select({
      id: supplierPayment.id,
      amount: supplierPayment.amount,
      method: supplierPayment.method,
      paidOn: supplierPayment.paidOn,
      reference: supplierPayment.reference,
      note: supplierPayment.note,
      reversesId: supplierPayment.reversesId,
      addedBy: user.name,
      createdAt: supplierPayment.createdAt,
    })
    .from(supplierPayment)
    .leftJoin(user, eq(user.id, supplierPayment.createdBy))
    .where(eq(supplierPayment.purchaseId, purchaseId))
    .orderBy(asc(supplierPayment.createdAt), asc(supplierPayment.id));
  const reversedIds = new Set(rows.map((r) => r.reversesId).filter(Boolean));
  return {
    purchaseId,
    total: p.total,
    ...figures({ ...p, paid: rows.reduce((n, r) => n + r.amount, 0) }),
    payments: rows.map((r) => ({
      ...r,
      // Supplier rows are never "advance" (CHECK supplier_payment_method_supplier, 0017).
      method: r.method as LedgerMethod,
      reversed: reversedIds.has(r.id),
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export type SupplierDue = {
  supplierId: string;
  /** Poisha owed on opening balances and received purchases at the caller's branches. */
  due: number;
  /** D110: unpaid opening balances, oldest first; they are paid before the purchases. */
  openings: {
    id: string;
    referenceNo: string;
    balanceDate: string;
    total: number;
    paid: number;
    due: number;
  }[];
  purchases: (PaymentFigures & {
    id: string;
    referenceNo: string;
    purchaseDate: string;
    total: number;
  })[];
};

const unpaidOf = (ctx: StaffContext, supplierId: string) => {
  const ids = ctx.branches.map((b) => b.id);
  return and(
    eq(purchase.organizationId, ctx.organization.id),
    eq(purchase.supplierId, supplierId),
    eq(purchase.status, "received"),
    ids.length ? inArray(purchase.branchId, ids) : sql`false`,
  );
};

async function assertSupplier(ctx: StaffContext, supplierId: string) {
  const [s] = await getDb()
    .select({ type: contact.type })
    .from(contact)
    .where(and(eq(contact.id, supplierId), eq(contact.organizationId, ctx.organization.id)));
  if (!s || s.type === "customer") throw new DomainError(404, "NOT_FOUND", "Supplier not found.");
}

/** What is owed to one supplier, purchase by purchase, oldest first. */
export async function supplierDue(ctx: StaffContext, supplierId: string): Promise<SupplierDue> {
  need(ctx, "purchases.view");
  await assertSupplier(ctx, supplierId);
  const rows = await getDb()
    .select({
      id: purchase.id,
      referenceNo: purchase.referenceNo,
      purchaseDate: purchase.purchaseDate,
      status: purchase.status,
      payTermValue: purchase.payTermValue,
      payTermUnit: purchase.payTermUnit,
      total: purchase.total,
      paid: paidSql,
    })
    .from(purchase)
    .where(unpaidOf(ctx, supplierId))
    .orderBy(asc(purchase.purchaseDate), asc(purchase.createdAt), asc(purchase.id));
  const purchases = rows
    .map(({ status, payTermValue, payTermUnit, ...r }) => ({
      id: r.id,
      referenceNo: r.referenceNo,
      purchaseDate: r.purchaseDate,
      total: r.total,
      ...figures({ ...r, status, payTermValue, payTermUnit }),
    }))
    .filter((r) => r.due > 0);
  const openings = (
    await getDb()
      .select({
        id: openingBalance.id,
        referenceNo: openingBalance.refNo,
        balanceDate: openingBalance.balanceDate,
        total: openingBalance.amount,
        due: openingLeftSql,
      })
      .from(openingBalance)
      .where(and(openingsOf(ctx, [supplierId]), sql`${openingLeftSql} > 0`))
      .orderBy(asc(openingBalance.balanceDate), asc(openingBalance.createdAt))
  ).map((o) => ({ ...o, paid: o.total - o.due }));
  const due = [...openings, ...purchases].reduce((n, r) => n + r.due, 0);
  return { supplierId, due, openings, purchases };
}

/** Purchase and opening due per supplier at the caller's branches (suppliers with nothing due are left out). */
export async function supplierDues(
  ctx: StaffContext,
  supplierIds: string[],
): Promise<Map<string, number>> {
  need(ctx, "purchases.view");
  const out = new Map<string, number>();
  const ids = ctx.branches.map((b) => b.id);
  if (!supplierIds.length || !ids.length) return out;
  const rows = await getDb()
    .select({
      supplierId: purchase.supplierId,
      due: sql<string>`sum(${purchase.total} - ${paidSql})::text`,
    })
    .from(purchase)
    .innerJoin(contact, eq(contact.id, purchase.supplierId))
    .where(
      and(
        eq(purchase.organizationId, ctx.organization.id),
        eq(purchase.status, "received"),
        inArray(purchase.branchId, ids),
        inArray(purchase.supplierId, supplierIds),
      ),
    )
    .groupBy(purchase.supplierId);
  const openings = await getDb()
    .select({
      supplierId: openingBalance.contactId,
      due: sql<string>`sum(${openingLeftSql})::text`,
    })
    .from(openingBalance)
    .where(openingsOf(ctx, supplierIds))
    .groupBy(openingBalance.contactId);
  for (const r of [...rows, ...openings]) {
    if (Number(r.due) > 0) out.set(r.supplierId, (out.get(r.supplierId) ?? 0) + Number(r.due));
  }
  return out;
}

export type SupplierPayResult = {
  supplierId: string;
  groupId: string;
  amount: number;
  /** What each received: opening balances (no purchase id) first, then the oldest purchase on. */
  allocations: { purchaseId: string | null; referenceNo: string; amount: number }[];
  due: number;
};

/**
 * D01 §3.5 "Pay" from the supplier: one amount, spread over the supplier's opening balances and
 * then the unpaid purchases, from the oldest on. Each gets its own payment row; the rows share a
 * group id.
 */
export async function paySupplier(
  ctx: StaffContext,
  supplierId: string,
  input: SupplierPaymentInput,
  key: string,
): Promise<{ result: SupplierPayResult; replayed: boolean }> {
  need(ctx, "purchases.pay");
  await assertSupplier(ctx, supplierId);
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "supplier-pay", key, { supplierId, input }, async () => {
      const registerId = await drawer(tx, ctx, input);
      await tx
        .select({ id: openingBalance.id })
        .from(openingBalance)
        .where(openingsOf(ctx, [supplierId]))
        .orderBy(asc(openingBalance.id))
        .for("update");
      // Read after the locks, so that a payment that was just committed is counted.
      const openings = await tx
        .select({
          id: openingBalance.id,
          branchId: openingBalance.branchId,
          supplierId: openingBalance.contactId,
          referenceNo: openingBalance.refNo,
          due: openingLeftSql,
        })
        .from(openingBalance)
        .where(and(openingsOf(ctx, [supplierId]), sql`${openingLeftSql} > 0`))
        .orderBy(asc(openingBalance.balanceDate), asc(openingBalance.createdAt));
      const open = await tx
        .select({
          id: purchase.id,
          branchId: purchase.branchId,
          supplierId: purchase.supplierId,
          referenceNo: purchase.referenceNo,
          status: purchase.status,
          total: purchase.total,
        })
        .from(purchase)
        .where(unpaidOf(ctx, supplierId))
        .orderBy(asc(purchase.purchaseDate), asc(purchase.createdAt), asc(purchase.id))
        .for("update");
      const dues: { p: LockedPurchase; due: number }[] = [];
      for (const p of open) {
        const due = p.total - (await paidOf(tx, p.id));
        if (due > 0) dues.push({ p, due });
      }
      const totalDue = [...openings, ...dues].reduce((n, d) => n + d.due, 0);
      if (input.amount > totalDue) {
        throw invalid(
          "amount",
          totalDue > 0
            ? `Only ${formatTaka(totalDue)} is due to this supplier`
            : "Nothing is due to this supplier",
        );
      }
      const groupId = crypto.randomUUID();
      const allocations: SupplierPayResult["allocations"] = [];
      let left = input.amount;
      for (const { due, ...o } of openings) {
        if (left === 0) break;
        const amount = Math.min(left, due);
        await recordOpeningPayment(tx, ctx, o, { ...input, amount }, { groupId, registerId });
        allocations.push({ purchaseId: null, referenceNo: o.referenceNo, amount });
        left -= amount;
      }
      for (const { p, due } of dues) {
        if (left === 0) break;
        const amount = Math.min(left, due);
        await recordPayment(tx, ctx, p, { ...input, amount }, { groupId, registerId });
        allocations.push({ purchaseId: p.id, referenceNo: p.referenceNo, amount });
        left -= amount;
      }
      return {
        supplierId,
        groupId,
        amount: input.amount,
        allocations,
        due: totalDue - input.amount,
      };
    }),
  );
}
