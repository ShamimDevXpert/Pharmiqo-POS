import "server-only";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import { expiryState, type ExpiryState } from "@/lib/stock";
import type {
  AdjustmentDirection,
  AdjustmentReason,
  AdjustmentStatus,
} from "@/lib/stock-documents";
import type {
  AdjustmentInput,
  AdjustmentListQuery,
  DecideAdjustmentInput,
  UpdateAdjustmentInput,
} from "@/lib/validation/stock-documents";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, stockAdjustment, stockAdjustmentLine } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { audit, invalid, like, nextNumber, stale, type Tx } from "@/server/domain/records";
import { expiryAlertDays } from "@/server/domain/settings";
import { idempotent, postStock } from "@/server/domain/stock";
import {
  checkLines,
  forbidden,
  uuids,
  worksAt,
  type CheckedLine,
} from "@/server/domain/stock-lots";

export const canCreateAdjustments = (ctx: StaffContext) =>
  ctx.permissions.has("adjustments.create");
export const canApproveAdjustments = (ctx: StaffContext) =>
  ctx.permissions.has("adjustments.approve");
export const canViewAdjustments = (ctx: StaffContext) =>
  ctx.permissions.has("adjustments.view") ||
  canCreateAdjustments(ctx) ||
  canApproveAdjustments(ctx);
const canSeeCost = (ctx: StaffContext) => ctx.permissions.has("catalog.manage");
const missing = () => new DomainError(404, "NOT_FOUND", "Stock adjustment not found.");

export type AdjustmentRow = {
  id: string;
  refNo: string;
  businessDate: string;
  branchName: string;
  direction: AdjustmentDirection;
  reason: AdjustmentReason;
  status: AdjustmentStatus;
  items: number;
  units: number;
  /** At the cost of the lots, poisha; null when the reader may not see cost. */
  value: number | null;
  note: string | null;
  createdByName: string;
  decidedByName: string | null;
};

function filters(ctx: StaffContext, q: AdjustmentListQuery): SQL {
  const ids = ctx.branches.map((b) => b.id).filter((id) => !q.branch || id === q.branch);
  const where: SQL[] = [
    sql`a.organization_id = ${ctx.organization.id}`,
    sql`a.branch_id in ${uuids(ids)}`,
  ];
  if (q.status !== "all") where.push(sql`a.status = ${q.status}`);
  if (q.direction !== "all") where.push(sql`a.direction = ${q.direction}`);
  if (q.reason !== "all") where.push(sql`a.reason = ${q.reason}`);
  if (q.from) where.push(sql`a.business_date >= ${q.from}::date`);
  if (q.to) where.push(sql`a.business_date <= ${q.to}::date`);
  if (q.q) {
    const text = like(q.q);
    where.push(sql`(a.ref_no ilike ${text} or a.note ilike ${text} or exists (
      select 1 from stock_adjustment_line l join product p on p.id = l.product_id join batch b on b.id = l.batch_id
      where l.adjustment_id = a.id and (concat_ws(' ', p.name, p.strength) ilike ${text} or p.sku ilike ${text} or b.lot_number ilike ${text})))`);
  }
  return sql.join(where, sql` and `);
}
const SUMS = sql`join lateral (
    select count(*)::int items, sum(l.quantity) units, sum(l.quantity * b.unit_cost) value
    from stock_adjustment_line l join batch b on b.id = l.batch_id where l.adjustment_id = a.id
  ) x on true`;

export async function listAdjustments(
  ctx: StaffContext,
  q: AdjustmentListQuery,
  opts: { all?: boolean } = {},
) {
  if (!canViewAdjustments(ctx)) throw forbidden();
  const where = filters(ctx, q);
  const by = {
    date: sql`a.business_date`,
    reference: sql`a.ref_no`,
    location: sql`lower(l.name)`,
    status: sql`a.status`,
    units: sql`x.units`,
  }[q.sort];
  const dir = sql.raw(q.dir);
  const db = getDb();
  const [rows, [sum]] = await Promise.all([
    db.execute<{
      id: string;
      ref_no: string;
      date: string;
      branch_name: string;
      direction: AdjustmentDirection;
      reason: AdjustmentReason;
      status: AdjustmentStatus;
      items: number;
      units: string;
      value: string;
      note: string | null;
      created: string;
      decided: string | null;
    }>(sql`select a.id, a.ref_no, a.business_date::text date, l.name branch_name, a.direction, a.reason, a.status,
        x.items, x.units::text units, x.value::text value, a.note,
        (select name from "user" where id = a.created_by) created,
        (select name from "user" where id = a.decided_by) decided
      from stock_adjustment a join branch l on l.id = a.branch_id ${SUMS}
      where ${where}
      order by ${by} ${dir}, a.created_at ${dir}, a.id
      ${opts.all ? sql`limit 20000` : sql`limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`}`),
    db.execute<{
      n: number;
      waiting: number;
      added: string;
      removed: string;
    }>(sql`select count(*)::int n, count(*) filter (where a.status = 'pending')::int waiting,
        coalesce(sum(x.value) filter (where a.status = 'applied' and a.direction = 'increase'), 0)::text added,
        coalesce(sum(x.value) filter (where a.status = 'applied' and a.direction = 'decrease'), 0)::text removed
      from stock_adjustment a ${SUMS} where ${where}`),
  ]);
  const cost = canSeeCost(ctx);
  return {
    items: rows.map((r): AdjustmentRow => ({
      id: r.id,
      refNo: r.ref_no,
      businessDate: r.date,
      branchName: r.branch_name,
      direction: r.direction,
      reason: r.reason,
      status: r.status,
      items: r.items,
      units: Number(r.units),
      value: cost ? Number(r.value) : null,
      note: r.note,
      createdByName: r.created,
      decidedByName: r.decided,
    })),
    total: sum?.n ?? 0,
    waiting: sum?.waiting ?? 0,
    /** Value put in and taken out by the applied ones; null without cost access. */
    added: cost ? Number(sum?.added ?? 0) : null,
    removed: cost ? Number(sum?.removed ?? 0) : null,
    costVisible: cost,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export type AdjustmentLine = {
  id: string;
  batchId: string;
  productId: string;
  productName: string;
  sku: string;
  unitName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  quantity: number;
  /** On the shelf now. */
  inStock: number;
  unitCost: number | null;
};
export type Adjustment = {
  id: string;
  refNo: string;
  businessDate: string;
  branchId: string;
  branchName: string;
  direction: AdjustmentDirection;
  reason: AdjustmentReason;
  status: AdjustmentStatus;
  note: string | null;
  version: number;
  createdByName: string;
  decidedOn: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  costVisible: boolean;
  lines: AdjustmentLine[];
  can: { edit: boolean; decide: boolean; withdraw: boolean };
};

export async function getAdjustment(ctx: StaffContext, id: string): Promise<Adjustment> {
  if (!canViewAdjustments(ctx)) throw forbidden();
  const db = getDb();
  const [a] = await db.execute<{
    ref_no: string;
    date: string;
    branch_id: string;
    branch_name: string;
    direction: AdjustmentDirection;
    reason: AdjustmentReason;
    status: AdjustmentStatus;
    note: string | null;
    version: number;
    created_by: string;
    created: string;
    decided_on: string | null;
    decided: string | null;
    decision_note: string | null;
  }>(sql`select a.ref_no, a.business_date::text date, a.branch_id, l.name branch_name, a.direction, a.reason,
      a.status, a.note, a.version, a.created_by, a.decided_on::text decided_on, a.decision_note,
      (select name from "user" where id = a.created_by) created,
      (select name from "user" where id = a.decided_by) decided
    from stock_adjustment a join branch l on l.id = a.branch_id
    where a.id = ${id} and a.organization_id = ${ctx.organization.id}`);
  if (!a || !worksAt(ctx, a.branch_id)) throw missing();
  const rows = await db.execute<{
    id: string;
    batch_id: string;
    product_id: string;
    name: string;
    strength: string | null;
    sku: string;
    unit_name: string;
    lot_number: string | null;
    expiry_date: string | null;
    quantity: number;
    in_stock: number;
    unit_cost: string;
  }>(sql`select l.id, l.batch_id, l.product_id, p.name, p.strength, p.sku, u.name unit_name, b.lot_number,
      b.expiry_date::text expiry_date, l.quantity, coalesce(sb.quantity, 0) in_stock, b.unit_cost::text unit_cost
    from stock_adjustment_line l join product p on p.id = l.product_id join unit u on u.id = p.unit_id
    join batch b on b.id = l.batch_id
    left join stock_balance sb on sb.batch_id = l.batch_id and sb.branch_id = ${a.branch_id}
    where l.adjustment_id = ${id} order by l.line_no`);
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(ctx.organization.id);
  const cost = canSeeCost(ctx);
  const pending = a.status === "pending";
  const own = a.created_by === ctx.user.id && canCreateAdjustments(ctx);
  return {
    id,
    refNo: a.ref_no,
    businessDate: a.date,
    branchId: a.branch_id,
    branchName: a.branch_name,
    direction: a.direction,
    reason: a.reason,
    status: a.status,
    note: a.note,
    version: a.version,
    createdByName: a.created,
    decidedOn: a.decided_on,
    decidedByName: a.decided,
    decisionNote: a.decision_note,
    costVisible: cost,
    lines: rows.map((r) => ({
      id: r.id,
      batchId: r.batch_id,
      productId: r.product_id,
      productName: productLabel(r),
      sku: r.sku,
      unitName: r.unit_name,
      lotNumber: r.lot_number,
      expiryDate: r.expiry_date,
      expiry: expiryState(r.expiry_date, today, soonDays),
      quantity: r.quantity,
      inStock: r.in_stock,
      unitCost: cost ? Number(r.unit_cost) : null,
    })),
    can: {
      edit: pending && own,
      decide: pending && canApproveAdjustments(ctx),
      withdraw: pending && own,
    },
  };
}

export type AdjustmentResult = {
  id: string;
  refNo: string;
  status: AdjustmentStatus;
  version: number;
};
type Head = typeof stockAdjustment.$inferSelect;
const resultOf = (a: Head): AdjustmentResult => ({
  id: a.id,
  refNo: a.refNo,
  status: a.status,
  version: a.version,
});
const ruleOf = (a: { direction: AdjustmentDirection; reason: AdjustmentReason }) => ({
  onHand: a.direction === "decrease",
  ...(a.reason === "expired" ? { expiry: "require" as const } : {}),
});
const units = (lines: { quantity: number }[]) => lines.reduce((n, l) => n + l.quantity, 0);

const insertLines = (tx: Tx, org: string, adjustmentId: string, lines: CheckedLine[]) =>
  tx.insert(stockAdjustmentLine).values(
    lines.map((l, i) => ({
      organizationId: org,
      adjustmentId,
      lineNo: i + 1,
      productId: l.productId,
      batchId: l.batchId,
      quantity: l.quantity,
    })),
  );

/** Moves the stock and closes the adjustment, in one step. */
async function apply(tx: Tx, ctx: StaffContext, a: Head, note: string | null): Promise<Head> {
  const saved = await tx
    .select()
    .from(stockAdjustmentLine)
    .where(eq(stockAdjustmentLine.adjustmentId, a.id))
    .orderBy(asc(stockAdjustmentLine.lineNo));
  const lines = await checkLines(tx, a.organizationId, a.branchId, saved, ruleOf(a), "saved");
  const [next] = await tx
    .update(stockAdjustment)
    .set({
      status: "applied",
      decidedOn: businessDate(new Date()),
      decidedBy: ctx.user.id,
      decisionNote: note,
      version: a.version + 1,
    })
    .where(eq(stockAdjustment.id, a.id))
    .returning();
  const up = a.direction === "increase";
  await postStock(
    tx,
    ctx,
    lines.map((l) => ({
      branchId: a.branchId,
      productId: l.productId,
      batchId: l.batchId,
      type: up ? "adjustment_in" : "adjustment_out",
      quantity: up ? l.quantity : -l.quantity,
      unitCost: l.unitCost,
      adjustmentId: a.id,
    })),
  );
  await audit(
    tx,
    ctx,
    "adjustment.applied",
    "stock_adjustment",
    a.id,
    {
      refNo: a.refNo,
      direction: a.direction,
      reason: a.reason,
      items: lines.length,
      units: units(lines),
      value: lines.reduce((n, l) => n + l.quantity * l.unitCost, 0),
      createdBy: a.createdBy,
    },
    a.branchId,
  );
  return next!;
}

/** D117: applied at once for someone who may approve; otherwise it waits and moves nothing. */
export async function createAdjustment(ctx: StaffContext, input: AdjustmentInput, key: string) {
  if (!canCreateAdjustments(ctx)) throw forbidden();
  const org = ctx.organization.id;
  if (!worksAt(ctx, input.branchId)) {
    throw invalid("branchId", "Choose a business location you work in");
  }
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-adjustment", key, input, async () => {
      // Held against being turned off meanwhile.
      const [place] = await tx
        .select({ on: branch.isActive })
        .from(branch)
        .where(eq(branch.id, input.branchId))
        .for("share");
      if (!place?.on) throw invalid("branchId", "Choose a business location you work in");
      const lines = await checkLines(
        tx,
        org,
        input.branchId,
        input.lines,
        ruleOf(input),
        "entered",
      );
      const today = businessDate(new Date());
      const year = Number(today.slice(0, 4));
      const refNo = `SA${year}/${String(await nextNumber(tx, org, "stock_adjustment", year)).padStart(4, "0")}`;
      const [a] = await tx
        .insert(stockAdjustment)
        .values({
          organizationId: org,
          refNo,
          branchId: input.branchId,
          direction: input.direction,
          reason: input.reason,
          businessDate: today,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning();
      await insertLines(tx, org, a!.id, lines);
      await audit(
        tx,
        ctx,
        "adjustment.created",
        "stock_adjustment",
        a!.id,
        {
          refNo,
          direction: input.direction,
          reason: input.reason,
          items: lines.length,
          units: units(lines),
        },
        input.branchId,
      );
      return resultOf(canApproveAdjustments(ctx) ? await apply(tx, ctx, a!, null) : a!);
    }),
  );
}

async function lockAdjustment(tx: Tx, ctx: StaffContext, id: string, version: number) {
  const [a] = await tx
    .select()
    .from(stockAdjustment)
    .where(and(eq(stockAdjustment.id, id), eq(stockAdjustment.organizationId, ctx.organization.id)))
    .for("update");
  if (!a || !worksAt(ctx, a.branchId)) throw missing();
  if (a.status !== "pending") {
    throw new DomainError(
      409,
      "ADJUSTMENT_DECIDED",
      "This adjustment has already been decided, so it cannot change.",
    );
  }
  if (a.version !== version) throw stale();
  return a;
}

/** The person who entered it can change it while it waits; its location stays. */
export async function updateAdjustment(
  ctx: StaffContext,
  id: string,
  input: UpdateAdjustmentInput,
): Promise<AdjustmentResult> {
  if (!canCreateAdjustments(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction(async (tx) => {
    const a = await lockAdjustment(tx, ctx, id, input.version);
    if (a.createdBy !== ctx.user.id) throw forbidden();
    if (input.branchId !== a.branchId) {
      throw invalid("branchId", "The location cannot be changed");
    }
    const lines = await checkLines(tx, org, a.branchId, input.lines, ruleOf(input), "entered");
    await tx.delete(stockAdjustmentLine).where(eq(stockAdjustmentLine.adjustmentId, id));
    await insertLines(tx, org, id, lines);
    const [next] = await tx
      .update(stockAdjustment)
      .set({
        direction: input.direction,
        reason: input.reason,
        note: input.note,
        version: a.version + 1,
      })
      .where(eq(stockAdjustment.id, id))
      .returning();
    await audit(
      tx,
      ctx,
      "adjustment.updated",
      "stock_adjustment",
      id,
      {
        refNo: a.refNo,
        direction: input.direction,
        reason: input.reason,
        lines: lines.map(({ batchId, quantity }) => ({ batchId, quantity })),
      },
      a.branchId,
    );
    return resultOf(next!);
  });
}

/** Approve or reject (adjustments.approve), or withdraw one's own request. */
export async function decideAdjustment(
  ctx: StaffContext,
  id: string,
  input: DecideAdjustmentInput,
  key: string,
) {
  const withdraw = input.decision === "withdraw";
  if (withdraw ? !canCreateAdjustments(ctx) : !canApproveAdjustments(ctx)) throw forbidden();
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-adjustment-decide", key, { id, input }, async () => {
      const a = await lockAdjustment(tx, ctx, id, input.version);
      if (withdraw && a.createdBy !== ctx.user.id) throw forbidden();
      if (input.decision === "approve") return resultOf(await apply(tx, ctx, a, input.note));
      const status = withdraw ? "withdrawn" : "rejected";
      const [next] = await tx
        .update(stockAdjustment)
        .set({
          status,
          decidedOn: businessDate(new Date()),
          decidedBy: ctx.user.id,
          decisionNote: input.note,
          version: a.version + 1,
        })
        .where(eq(stockAdjustment.id, id))
        .returning();
      await audit(
        tx,
        ctx,
        `adjustment.${status}`,
        "stock_adjustment",
        id,
        { refNo: a.refNo, note: input.note },
        a.branchId,
      );
      return resultOf(next!);
    }),
  );
}
