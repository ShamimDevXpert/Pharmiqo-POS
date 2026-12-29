import "server-only";
import { aliasedTable, and, asc, count, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { BUSINESS_TZ } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { cashDifference, SHORTAGE_REASON_REQUIRED, type RegisterStatus } from "@/lib/registers";
import type {
  CloseRegisterInput,
  OpenRegisterInput,
  RegisterListQuery,
} from "@/lib/validation/registers";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, branch, cashRegister, user } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import type { Tx } from "@/server/domain/records";

/** D57: open, view and close one's own register. */
export const canUseRegister = (ctx: StaffContext) => ctx.permissions.has("pos.sell");
/** D57: see every register of one's locations and close another user's. */
export const canManageRegisters = (ctx: StaffContext) => ctx.permissions.has("registers.manage");
export const canSeeRegisters = (ctx: StaffContext) =>
  canUseRegister(ctx) || canManageRegisters(ctx);

const forbidden = () => new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
const notFound = () => new DomainError(404, "NOT_FOUND", "Cash register not found.");
const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/**
 * Cash the drawer of the register of the surrounding query should hold now, poisha (D56).
 * Opening cash plus the cash payments of its sales (stored net of change, D63, D64). Every later
 * cash movement of the shift is added HERE and nowhere else, so that the details, the list and
 * the closing agree.
 */
const cashSalesExpr = sql`coalesce((select sum(p.amount) from sale_payment p where p.register_id = "cash_register"."id" and p.method = 'cash' and p.customer_payment_id is null), 0)`;
/**
 * D88: cash received from customers outside a sale. The sale payments such a receipt writes
 * (customer_payment_id set) are the same money and are left out of `cashSalesExpr`.
 */
const cashReceiptsExpr = sql`coalesce((select sum(c.amount) from customer_payment c where c.register_id = "cash_register"."id" and c.method = 'cash'), 0)`;
/** D96: cash paid back for sale returns out of this register. */
const cashRefundsExpr = sql`coalesce((select sum(r.refund_amount) from sale_return r where r.register_id = "cash_register"."id" and r.refund_method = 'cash'), 0)`;
/** D112: cash paid to suppliers out of this register; a reversed payment came back into it. */
const cashSuppliersExpr = sql`coalesce((select sum(p.amount) from supplier_payment p where p.register_id = "cash_register"."id" and p.method = 'cash'), 0)`;
/** D111: cash advance balance paid back to customers out of this register. */
const cashAdvancesExpr = sql`coalesce((select sum(a.amount) from advance_refund a where a.register_id = "cash_register"."id" and a.method = 'cash'), 0)`;
/** Cash taken for sales in the shift, net of change (D63). */
export const cashSalesSql = sql<number>`(${cashSalesExpr})::bigint`.mapWith(Number);
/** Cash received from customers in the shift: dues collected and advances (D85, D88). */
export const cashReceiptsSql = sql<number>`(${cashReceiptsExpr})::bigint`.mapWith(Number);
/** Cash paid back for sale returns in the shift (D96). */
export const cashRefundsSql = sql<number>`(${cashRefundsExpr})::bigint`.mapWith(Number);
/** Cash paid to suppliers in the shift, less what was reversed (D112). */
export const cashSuppliersSql = sql<number>`(${cashSuppliersExpr})::bigint`.mapWith(Number);
/** Cash advance balance paid back to customers in the shift (D111). */
export const cashAdvancesSql = sql<number>`(${cashAdvancesExpr})::bigint`.mapWith(Number);
export const expectedCashSql =
  sql<number>`("cash_register"."opening_cash" + ${cashSalesExpr} + ${cashReceiptsExpr} - ${cashRefundsExpr} - ${cashSuppliersExpr} - ${cashAdvancesExpr})::bigint`.mapWith(
    Number,
  );

export type Register = {
  id: string;
  status: RegisterStatus;
  branchId: string;
  branchName: string;
  openedById: string;
  openedByName: string;
  openedAt: string;
  openingCash: number;
  openingNote: string | null;
  /** Cash taken for sales in the shift, net of change. */
  cashSales: number;
  /** Cash received from customers in the shift (D88). */
  cashReceipts: number;
  /** D96: cash paid back for sale returns. */
  cashRefunds: number;
  /** D112: cash paid to suppliers. */
  cashSuppliers: number;
  /** D111: cash advance balance paid back to customers. */
  cashAdvances: number;
  /** Open: what the drawer should hold now. Closed: what it should have held at closing. */
  expectedCash: number;
  closedByName: string | null;
  closedAt: string | null;
  countedCash: number | null;
  /** Counted minus expected; null while open. */
  difference: number | null;
  cardSlips: number | null;
  cheques: number | null;
  closingNote: string | null;
  /** The caller opened it. */
  mine: boolean;
};

const closer = aliasedTable(user, "closer");
const columns = {
  id: cashRegister.id,
  status: cashRegister.status,
  branchId: cashRegister.branchId,
  branchName: branch.name,
  openedById: cashRegister.openedBy,
  openedByName: user.name,
  openedAt: cashRegister.openedAt,
  openingCash: cashRegister.openingCash,
  openingNote: cashRegister.openingNote,
  cashSales: cashSalesSql,
  cashReceipts: cashReceiptsSql,
  cashRefunds: cashRefundsSql,
  cashSuppliers: cashSuppliersSql,
  cashAdvances: cashAdvancesSql,
  liveExpected: expectedCashSql,
  storedExpected: cashRegister.expectedCash,
  closedByName: closer.name,
  closedAt: cashRegister.closedAt,
  countedCash: cashRegister.countedCash,
  cardSlips: cashRegister.cardSlips,
  cheques: cashRegister.cheques,
  closingNote: cashRegister.closingNote,
};

function rows(db: ReturnType<typeof getDb>) {
  return db
    .select(columns)
    .from(cashRegister)
    .innerJoin(branch, eq(branch.id, cashRegister.branchId))
    .innerJoin(user, eq(user.id, cashRegister.openedBy))
    .leftJoin(closer, eq(closer.id, cashRegister.closedBy));
}
type Row = Omit<Register, "openedAt" | "closedAt" | "expectedCash" | "difference" | "mine"> & {
  openedAt: Date;
  closedAt: Date | null;
  liveExpected: number;
  storedExpected: number | null;
};

function shape(ctx: StaffContext, r: Row): Register {
  const { liveExpected, storedExpected, openedAt, closedAt, ...rest } = r;
  const expectedCash = storedExpected ?? liveExpected;
  return {
    ...rest,
    openedAt: openedAt.toISOString(),
    closedAt: closedAt ? closedAt.toISOString() : null,
    expectedCash,
    difference: r.countedCash === null ? null : cashDifference(r.countedCash, expectedCash),
    mine: r.openedById === ctx.user.id,
  };
}

/**
 * Registers the caller may see: their own with `pos.sell`; with `registers.manage` also every
 * register at the locations they work in.
 */
function visible(ctx: StaffContext): SQL {
  const own = canUseRegister(ctx) ? eq(cashRegister.openedBy, ctx.user.id) : sql`false`;
  const branchIds = ctx.branches.map((b) => b.id);
  const managed =
    canManageRegisters(ctx) && branchIds.length
      ? inArray(cashRegister.branchId, branchIds)
      : sql`false`;
  return and(eq(cashRegister.organizationId, ctx.organization.id), or(own, managed))!;
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === constraint) return true;
  return e?.cause ? isUniqueViolation(e.cause, constraint) : false;
}

/** The caller's open register, at whichever location it was opened; null when there is none. */
export async function currentRegister(ctx: StaffContext): Promise<Register | null> {
  if (!canUseRegister(ctx)) throw forbidden();
  const [r] = await rows(getDb()).where(
    and(
      eq(cashRegister.organizationId, ctx.organization.id),
      eq(cashRegister.openedBy, ctx.user.id),
      eq(cashRegister.status, "open"),
    ),
  );
  return r ? shape(ctx, r) : null;
}

export async function getRegister(ctx: StaffContext, id: string): Promise<Register> {
  if (!canSeeRegisters(ctx)) throw forbidden();
  const [r] = await rows(getDb()).where(and(eq(cashRegister.id, id), visible(ctx)));
  if (!r) throw notFound();
  return shape(ctx, r);
}

/**
 * The caller's open register, held against closing until the transaction ends (D64). With `payOut`
 * it is held for this transaction alone and must have the cash: money cannot leave an empty drawer.
 */
export async function holdOwnRegister(
  tx: Tx,
  ctx: StaffContext,
  opts: { before: string; payOut?: { method: PaymentMethod; amount: number } },
): Promise<{ id: string; branchId: string }> {
  const [register] = await tx
    .select({ id: cashRegister.id, branchId: cashRegister.branchId })
    .from(cashRegister)
    .where(
      and(
        eq(cashRegister.organizationId, ctx.organization.id),
        eq(cashRegister.openedBy, ctx.user.id),
        eq(cashRegister.status, "open"),
      ),
    )
    .for(opts.payOut ? "update" : "share");
  if (!register) {
    throw new DomainError(
      409,
      "REGISTER_REQUIRED",
      `Open your cash register before ${opts.before}.`,
    );
  }
  if (!ctx.branches.some((b) => b.id === register.branchId)) {
    throw new AuthError(
      403,
      "BRANCH_ACCESS",
      "You no longer work at the business location of your open register. Ask a manager to close it.",
    );
  }
  if (opts.payOut?.method === "cash") {
    const [r] = await tx
      .select({ cash: expectedCashSql })
      .from(cashRegister)
      .where(eq(cashRegister.id, register.id));
    const cash = Math.max(r!.cash, 0);
    if (opts.payOut.amount > cash) {
      throw new DomainError(
        409,
        "REGISTER_SHORT",
        `Your cash register holds only ${formatTaka(cash)} in cash.`,
        [{ path: "amount", message: `Only ${formatTaka(cash)} cash is in your register` }],
      );
    }
  }
  return register;
}

/** D55: start a shift with the cash in the drawer. One open register per user. */
export async function openRegister(ctx: StaffContext, input: OpenRegisterInput): Promise<Register> {
  if (!canUseRegister(ctx)) throw forbidden();
  if (!ctx.branches.some((b) => b.id === input.branchId)) {
    throw invalid("branchId", "Choose one of your business locations");
  }
  const alreadyOpen = () =>
    new DomainError(
      409,
      "REGISTER_OPEN",
      "You already have an open cash register. Close it before opening another.",
    );
  try {
    const id = await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(cashRegister)
        .values({
          organizationId: ctx.organization.id,
          branchId: input.branchId,
          openedBy: ctx.user.id,
          openingCash: input.openingCash,
          openingNote: input.note,
        })
        .returning({ id: cashRegister.id });
      if (!row) throw new Error("Register insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        branchId: input.branchId,
        actorUserId: ctx.user.id,
        action: "register.opened",
        entityType: "cash_register",
        entityId: row.id,
        data: { openingCash: input.openingCash, note: input.note },
      });
      return row.id;
    });
    return await getRegister(ctx, id);
  } catch (err) {
    // "One open register per user" is the unique index `cash_register_one_open_uq` and nothing
    // else, so two requests at once are refused the same way as a second request later.
    if (isUniqueViolation(err, "cash_register_one_open_uq")) throw alreadyOpen();
    throw err;
  }
}

/**
 * D56: close a shift. The expected cash is fixed at this moment under a row lock, so nothing
 * can be added to the register between the reading and the closing.
 */
export async function closeRegister(
  ctx: StaffContext,
  id: string,
  input: CloseRegisterInput,
): Promise<Register> {
  if (!canSeeRegisters(ctx)) throw forbidden();
  await getDb().transaction(async (tx) => {
    // The lock waits for sales that are being posted in this register (they hold it shared).
    const [locked] = await tx
      .select({
        id: cashRegister.id,
        status: cashRegister.status,
        branchId: cashRegister.branchId,
        openedBy: cashRegister.openedBy,
      })
      .from(cashRegister)
      .where(and(eq(cashRegister.id, id), visible(ctx)))
      .for("update");
    // Read in a statement of its own, after the lock: only then does it see the payments of a
    // sale that was committed while this closing waited.
    const [sum] = locked
      ? await tx
          .select({ expected: expectedCashSql })
          .from(cashRegister)
          .where(eq(cashRegister.id, locked.id))
      : [];
    const r = locked && sum ? { ...locked, expected: sum.expected } : null;
    if (!r) throw notFound();
    // D57: whoever may see an open register may close it (its user, or a manager of its
    // location); `visible` above is that rule.
    if (r.status === "closed") {
      throw new DomainError(409, "REGISTER_CLOSED", "This cash register is already closed.");
    }
    // D56: cash is missing, so the closing says why.
    if (input.countedCash < r.expected && !input.note) {
      throw invalid("note", SHORTAGE_REASON_REQUIRED);
    }
    await tx
      .update(cashRegister)
      .set({
        status: "closed",
        closedBy: ctx.user.id,
        closedAt: sql`now()`,
        expectedCash: r.expected,
        countedCash: input.countedCash,
        cardSlips: input.cardSlips,
        cheques: input.cheques,
        closingNote: input.note,
      })
      .where(eq(cashRegister.id, r.id));
    await tx.insert(auditEvent).values({
      organizationId: ctx.organization.id,
      branchId: r.branchId,
      actorUserId: ctx.user.id,
      action: "register.closed",
      entityType: "cash_register",
      entityId: r.id,
      data: {
        openedBy: r.openedBy,
        expectedCash: r.expected,
        countedCash: input.countedCash,
        difference: cashDifference(input.countedCash, r.expected),
        cardSlips: input.cardSlips,
        cheques: input.cheques,
        note: input.note,
      },
    });
  });
  return getRegister(ctx, id);
}

export type RegisterList = {
  items: Register[];
  total: number;
  page: number;
  pageSize: number;
  /** Everyone's registers are listed (the caller has `registers.manage`). */
  all: boolean;
};

export async function listRegisters(
  ctx: StaffContext,
  q: RegisterListQuery,
  opts: { all?: boolean } = {},
): Promise<RegisterList> {
  if (!canSeeRegisters(ctx)) throw forbidden();
  const where: SQL[] = [visible(ctx)];
  if (q.branch) where.push(eq(cashRegister.branchId, q.branch));
  if (q.user) where.push(eq(cashRegister.openedBy, q.user));
  if (q.status !== "all") where.push(eq(cashRegister.status, q.status));
  // Business dates: a shift belongs to the day it was opened on, in Dhaka.
  const openedOn = sql`(${cashRegister.openedAt} at time zone ${BUSINESS_TZ})::date`;
  if (q.from) where.push(sql`${openedOn} >= ${q.from}::date`);
  if (q.to) where.push(sql`${openedOn} <= ${q.to}::date`);

  const expected = sql`coalesce(${cashRegister.expectedCash}, ${expectedCashSql})`;
  const by = {
    opened: sql`${cashRegister.openedAt}`,
    closed: sql`${cashRegister.closedAt}`,
    location: sql`lower(${branch.name})`,
    user: sql`lower(${user.name})`,
    opening: sql`${cashRegister.openingCash}`,
    expected,
    counted: sql`${cashRegister.countedCash}`,
    difference: sql`${cashRegister.countedCash} - ${cashRegister.expectedCash}`,
  }[q.sort];
  const order = q.dir === "asc" ? sql`${by} asc nulls last` : sql`${by} desc nulls last`;
  const db = getDb();
  const [items, [sum]] = await Promise.all([
    rows(db)
      .where(and(...where))
      .orderBy(order, desc(cashRegister.openedAt), asc(cashRegister.id))
      .limit(opts.all ? 20000 : q.pageSize)
      .offset(opts.all ? 0 : (q.page - 1) * q.pageSize),
    db
      .select({ n: count() })
      .from(cashRegister)
      .where(and(...where)),
  ]);
  return {
    items: items.map((r) => shape(ctx, r)),
    total: sum?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
    all: canManageRegisters(ctx),
  };
}

/** Users who opened a register the caller may see, for the list's filter. */
export async function registerUsers(ctx: StaffContext): Promise<{ id: string; name: string }[]> {
  if (!canSeeRegisters(ctx)) throw forbidden();
  return getDb()
    .selectDistinct({ id: user.id, name: user.name })
    .from(cashRegister)
    .innerJoin(user, eq(user.id, cashRegister.openedBy))
    .where(visible(ctx))
    .orderBy(asc(user.name), asc(user.id));
}
