import "server-only";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import { expiryState, type ExpiryState } from "@/lib/stock";
import { positionText, type TransferStatus } from "@/lib/stock-documents";
import type {
  CancelTransferInput,
  CreateTransferInput,
  ReceiveTransferInput,
  TransferListQuery,
  UpdateTransferInput,
} from "@/lib/validation/stock-documents";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, stockTransfer, stockTransferLine } from "@/server/db/schema";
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

export const canCreateTransfers = (ctx: StaffContext) => ctx.permissions.has("transfers.create");
export const canReceiveTransfers = (ctx: StaffContext) => ctx.permissions.has("transfers.receive");
export const canViewTransfers = (ctx: StaffContext) =>
  ctx.permissions.has("transfers.view") || canCreateTransfers(ctx) || canReceiveTransfers(ctx);
const canSeeCost = (ctx: StaffContext) => ctx.permissions.has("catalog.manage");
const missing = () => new DomainError(404, "NOT_FOUND", "Stock transfer not found.");

/** The active locations stock can be sent to: also those the sender does not work in. */
export async function transferTargets(ctx: StaffContext): Promise<{ id: string; name: string }[]> {
  if (!canCreateTransfers(ctx)) throw forbidden();
  return getDb()
    .select({ id: branch.id, name: branch.name })
    .from(branch)
    .where(and(eq(branch.organizationId, ctx.organization.id), eq(branch.isActive, true)))
    .orderBy(asc(branch.name), asc(branch.code));
}

export type TransferRow = {
  id: string;
  refNo: string;
  businessDate: string;
  fromBranchId: string;
  fromName: string;
  toBranchId: string;
  toName: string;
  status: TransferStatus;
  items: number;
  units: number;
  /** Units that did not arrive; null until it is received. */
  missing: number | null;
  /** At the cost of the lots, poisha; null when the reader may not see cost. */
  value: number | null;
  createdByName: string;
};

function filters(ctx: StaffContext, q: TransferListQuery): SQL {
  const mine = ctx.branches.map((b) => b.id);
  const where: SQL[] = [
    sql`s.organization_id = ${ctx.organization.id}`,
    // Both ends see a transfer; a location filter means either end.
    sql`(s.from_branch_id in ${uuids(mine)} or s.to_branch_id in ${uuids(mine)})`,
  ];
  if (q.branch) {
    where.push(sql`(s.from_branch_id = ${q.branch}::uuid or s.to_branch_id = ${q.branch}::uuid)`);
  }
  if (q.status !== "all") where.push(sql`s.status = ${q.status}`);
  if (q.from) where.push(sql`s.business_date >= ${q.from}::date`);
  if (q.to) where.push(sql`s.business_date <= ${q.to}::date`);
  if (q.q) {
    const text = like(q.q);
    where.push(sql`(s.ref_no ilike ${text} or s.note ilike ${text} or exists (
      select 1 from stock_transfer_line l join product p on p.id = l.product_id join batch b on b.id = l.batch_id
      where l.transfer_id = s.id and (concat_ws(' ', p.name, p.strength) ilike ${text} or p.sku ilike ${text} or b.lot_number ilike ${text})))`);
  }
  return sql.join(where, sql` and `);
}
const SUMS = sql`join lateral (
    select count(*)::int items, sum(l.quantity) units, sum(l.quantity - l.received_quantity) missing,
      sum(l.quantity * b.unit_cost) value
    from stock_transfer_line l join batch b on b.id = l.batch_id where l.transfer_id = s.id
  ) x on true`;

export async function listTransfers(
  ctx: StaffContext,
  q: TransferListQuery,
  opts: { all?: boolean } = {},
) {
  if (!canViewTransfers(ctx)) throw forbidden();
  const where = filters(ctx, q);
  const by = {
    date: sql`s.business_date`,
    reference: sql`s.ref_no`,
    source: sql`lower(f.name)`,
    target: sql`lower(t.name)`,
    status: sql`s.status`,
    units: sql`x.units`,
  }[q.sort];
  const dir = sql.raw(q.dir);
  const db = getDb();
  const [rows, [sum]] = await Promise.all([
    db.execute<{
      id: string;
      ref_no: string;
      date: string;
      from_branch_id: string;
      from_name: string;
      to_branch_id: string;
      to_name: string;
      status: TransferStatus;
      items: number;
      units: string;
      missing: string | null;
      value: string;
      by_name: string;
    }>(sql`select s.id, s.ref_no, s.business_date::text date, s.from_branch_id, f.name from_name,
        s.to_branch_id, t.name to_name, s.status, x.items, x.units::text units, x.missing::text missing,
        x.value::text value, (select w.name from "user" w where w.id = s.created_by) by_name
      from stock_transfer s join branch f on f.id = s.from_branch_id join branch t on t.id = s.to_branch_id ${SUMS}
      where ${where}
      order by ${by} ${dir}, s.created_at ${dir}, s.id
      ${opts.all ? sql`limit 20000` : sql`limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`}`),
    db.execute<{ n: number; on_way: string }>(sql`select count(*)::int n,
        coalesce(sum(x.units) filter (where s.status = 'in_transit'), 0)::text on_way
      from stock_transfer s ${SUMS} where ${where}`),
  ]);
  const cost = canSeeCost(ctx);
  return {
    items: rows.map((r): TransferRow => ({
      id: r.id,
      refNo: r.ref_no,
      businessDate: r.date,
      fromBranchId: r.from_branch_id,
      fromName: r.from_name,
      toBranchId: r.to_branch_id,
      toName: r.to_name,
      status: r.status,
      items: r.items,
      units: Number(r.units),
      missing: r.missing === null ? null : Number(r.missing),
      value: cost ? Number(r.value) : null,
      createdByName: r.by_name,
    })),
    total: sum?.n ?? 0,
    unitsOnTheWay: Number(sum?.on_way ?? 0),
    costVisible: cost,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export type TransferLine = {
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
  receivedQuantity: number | null;
  /** Shelf at the sending location, to pick it from. */
  position: string | null;
  unitCost: number | null;
};
export type Transfer = {
  id: string;
  refNo: string;
  businessDate: string;
  fromBranchId: string;
  fromName: string;
  toBranchId: string;
  toName: string;
  status: TransferStatus;
  note: string | null;
  version: number;
  createdByName: string;
  sentOn: string | null;
  sentByName: string | null;
  closedOn: string | null;
  closedByName: string | null;
  closeNote: string | null;
  costVisible: boolean;
  lines: TransferLine[];
  /** What the reader may do with it now. */
  can: { edit: boolean; send: boolean; receive: boolean; cancel: boolean };
};

export async function getTransfer(ctx: StaffContext, id: string): Promise<Transfer> {
  if (!canViewTransfers(ctx)) throw forbidden();
  const db = getDb();
  const [s] = await db.execute<{
    ref_no: string;
    date: string;
    from_branch_id: string;
    from_name: string;
    to_branch_id: string;
    to_name: string;
    status: TransferStatus;
    note: string | null;
    version: number;
    created: string;
    sent_on: string | null;
    sent: string | null;
    closed_on: string | null;
    closed: string | null;
    close_note: string | null;
  }>(sql`select s.ref_no, s.business_date::text date, s.from_branch_id, f.name from_name, s.to_branch_id,
      t.name to_name, s.status, s.note, s.version, s.sent_on::text sent_on, s.closed_on::text closed_on, s.close_note,
      (select name from "user" where id = s.created_by) created,
      (select name from "user" where id = s.sent_by) sent,
      (select name from "user" where id = s.closed_by) closed
    from stock_transfer s join branch f on f.id = s.from_branch_id join branch t on t.id = s.to_branch_id
    where s.id = ${id} and s.organization_id = ${ctx.organization.id}`);
  if (!s || !(worksAt(ctx, s.from_branch_id) || worksAt(ctx, s.to_branch_id))) throw missing();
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
    received_quantity: number | null;
    rack: string | null;
    row_name: string | null;
    position: string | null;
    rack_location: string | null;
    unit_cost: string;
  }>(sql`select l.id, l.batch_id, l.product_id, p.name, p.strength, p.sku, u.name unit_name, b.lot_number,
      b.expiry_date::text expiry_date, l.quantity, l.received_quantity, pp.rack, pp.row_name, pp.position,
      p.rack_location, b.unit_cost::text unit_cost
    from stock_transfer_line l join product p on p.id = l.product_id join unit u on u.id = p.unit_id
    join batch b on b.id = l.batch_id
    left join product_position pp on pp.product_id = p.id and pp.branch_id = ${s.from_branch_id}
    where l.transfer_id = ${id} order by l.line_no`);
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(ctx.organization.id);
  const cost = canSeeCost(ctx);
  const sender = canCreateTransfers(ctx) && worksAt(ctx, s.from_branch_id);
  return {
    id,
    refNo: s.ref_no,
    businessDate: s.date,
    fromBranchId: s.from_branch_id,
    fromName: s.from_name,
    toBranchId: s.to_branch_id,
    toName: s.to_name,
    status: s.status,
    note: s.note,
    version: s.version,
    createdByName: s.created,
    sentOn: s.sent_on,
    sentByName: s.sent,
    closedOn: s.closed_on,
    closedByName: s.closed,
    closeNote: s.close_note,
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
      receivedQuantity: r.received_quantity,
      position: positionText(
        { rack: r.rack, rowName: r.row_name, position: r.position },
        r.rack_location,
      ),
      unitCost: cost ? Number(r.unit_cost) : null,
    })),
    can: {
      edit: sender && s.status === "pending",
      send: sender && s.status === "pending",
      receive:
        canReceiveTransfers(ctx) && worksAt(ctx, s.to_branch_id) && s.status === "in_transit",
      cancel: sender && (s.status === "pending" || s.status === "in_transit"),
    },
  };
}

export type TransferResult = { id: string; refNo: string; status: TransferStatus; version: number };
type Head = typeof stockTransfer.$inferSelect;
const resultOf = (s: Head): TransferResult => ({
  id: s.id,
  refNo: s.refNo,
  status: s.status,
  version: s.version,
});

/** The transfer, locked, for someone who works at the end that acts, still as they saw it. */
async function lockTransfer(
  tx: Tx,
  ctx: StaffContext,
  id: string,
  end: "from" | "to",
  states: TransferStatus[],
  version: number,
): Promise<Head> {
  const [s] = await tx
    .select()
    .from(stockTransfer)
    .where(and(eq(stockTransfer.id, id), eq(stockTransfer.organizationId, ctx.organization.id)))
    .for("update");
  if (!s || !(worksAt(ctx, s.fromBranchId) || worksAt(ctx, s.toBranchId))) throw missing();
  if (!worksAt(ctx, end === "from" ? s.fromBranchId : s.toBranchId)) throw forbidden();
  if (!states.includes(s.status)) {
    throw new DomainError(
      409,
      "TRANSFER_STATE",
      {
        pending: "This transfer has not been sent yet.",
        in_transit: "This transfer is already on its way.",
        received: "This transfer has already been received.",
        cancelled: "This transfer has been cancelled.",
      }[s.status],
    );
  }
  if (s.version !== version) throw stale();
  return s;
}

/** Both locations, held against being turned off meanwhile; the target has to be in use. */
async function assertPlaces(tx: Tx, org: string, from: string, to: string) {
  const rows = await tx
    .select({ id: branch.id })
    .from(branch)
    .where(
      and(
        eq(branch.organizationId, org),
        eq(branch.isActive, true),
        inArray(branch.id, [from, to]),
      ),
    )
    .orderBy(asc(branch.id))
    .for("share");
  if (!rows.some((r) => r.id === to)) {
    throw invalid("toBranchId", "Choose the location it goes to");
  }
  if (!rows.some((r) => r.id === from)) {
    throw invalid("fromBranchId", "Choose the location it leaves");
  }
}

const insertLines = (tx: Tx, org: string, transferId: string, lines: CheckedLine[]) =>
  tx.insert(stockTransferLine).values(
    lines.map((l, i) => ({
      organizationId: org,
      transferId,
      lineNo: i + 1,
      productId: l.productId,
      batchId: l.batchId,
      quantity: l.quantity,
    })),
  );
const linesOf = (tx: Tx, id: string) =>
  tx
    .select()
    .from(stockTransferLine)
    .where(eq(stockTransferLine.transferId, id))
    .orderBy(asc(stockTransferLine.lineNo));
const units = (lines: { quantity: number }[]) => lines.reduce((n, l) => n + l.quantity, 0);
/** Only lots that may still be sold travel; expired stock is written off where it stands. */
const RULE = { onHand: true, expiry: "refuse" } as const;

/** D115: the units leave the first location now. */
async function send(tx: Tx, ctx: StaffContext, s: Head): Promise<Head> {
  const saved = await linesOf(tx, s.id);
  const lines = await checkLines(tx, s.organizationId, s.fromBranchId, saved, RULE, "saved");
  const [next] = await tx
    .update(stockTransfer)
    .set({
      status: "in_transit",
      sentOn: businessDate(new Date()),
      sentBy: ctx.user.id,
      version: s.version + 1,
    })
    .where(eq(stockTransfer.id, s.id))
    .returning();
  await postStock(
    tx,
    ctx,
    lines.map((l) => ({
      branchId: s.fromBranchId,
      productId: l.productId,
      batchId: l.batchId,
      type: "transfer_out",
      quantity: -l.quantity,
      unitCost: l.unitCost,
      transferId: s.id,
    })),
  );
  await audit(
    tx,
    ctx,
    "transfer.sent",
    "stock_transfer",
    s.id,
    { refNo: s.refNo, toBranchId: s.toBranchId, items: lines.length, units: units(lines) },
    s.fromBranchId,
  );
  return next!;
}

export async function createTransfer(ctx: StaffContext, input: CreateTransferInput, key: string) {
  if (!canCreateTransfers(ctx)) throw forbidden();
  const org = ctx.organization.id;
  if (!worksAt(ctx, input.fromBranchId)) {
    throw invalid("fromBranchId", "Choose a business location you work in");
  }
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-transfer", key, input, async () => {
      await assertPlaces(tx, org, input.fromBranchId, input.toBranchId);
      const lines = await checkLines(tx, org, input.fromBranchId, input.lines, RULE, "entered");
      const today = businessDate(new Date());
      const year = Number(today.slice(0, 4));
      const refNo = `ST${year}/${String(await nextNumber(tx, org, "stock_transfer", year)).padStart(4, "0")}`;
      const [s] = await tx
        .insert(stockTransfer)
        .values({
          organizationId: org,
          refNo,
          fromBranchId: input.fromBranchId,
          toBranchId: input.toBranchId,
          businessDate: today,
          note: input.note,
          createdBy: ctx.user.id,
        })
        .returning();
      await insertLines(tx, org, s!.id, lines);
      await audit(
        tx,
        ctx,
        "transfer.created",
        "stock_transfer",
        s!.id,
        { refNo, toBranchId: input.toBranchId, items: lines.length, units: units(lines) },
        input.fromBranchId,
      );
      return resultOf(input.send ? await send(tx, ctx, s!) : s!);
    }),
  );
}

/** Only a pending transfer changes; the location it leaves stays, because its lots belong there. */
export async function updateTransfer(
  ctx: StaffContext,
  id: string,
  input: UpdateTransferInput,
): Promise<TransferResult> {
  if (!canCreateTransfers(ctx)) throw forbidden();
  const org = ctx.organization.id;
  return getDb().transaction(async (tx) => {
    const s = await lockTransfer(tx, ctx, id, "from", ["pending"], input.version);
    if (input.fromBranchId !== s.fromBranchId) {
      throw invalid("fromBranchId", "The location it leaves cannot be changed");
    }
    await assertPlaces(tx, org, s.fromBranchId, input.toBranchId);
    const lines = await checkLines(tx, org, s.fromBranchId, input.lines, RULE, "entered");
    await tx.delete(stockTransferLine).where(eq(stockTransferLine.transferId, id));
    await insertLines(tx, org, id, lines);
    const [next] = await tx
      .update(stockTransfer)
      .set({ toBranchId: input.toBranchId, note: input.note, version: s.version + 1 })
      .where(eq(stockTransfer.id, id))
      .returning();
    await audit(
      tx,
      ctx,
      "transfer.updated",
      "stock_transfer",
      id,
      {
        refNo: s.refNo,
        toBranchId: input.toBranchId,
        lines: lines.map(({ batchId, quantity }) => ({ batchId, quantity })),
      },
      s.fromBranchId,
    );
    return resultOf(next!);
  });
}

export async function sendTransfer(ctx: StaffContext, id: string, version: number, key: string) {
  if (!canCreateTransfers(ctx)) throw forbidden();
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-transfer-send", key, { id, version }, async () => {
      const s = await lockTransfer(tx, ctx, id, "from", ["pending"], version);
      await assertPlaces(tx, s.organizationId, s.fromBranchId, s.toBranchId);
      return resultOf(await send(tx, ctx, s));
    }),
  );
}

/**
 * D115: what arrived enters the second location as the same lots. Units that did not arrive have
 * left the business: they stay on the transfer as missing, with a note that says what happened.
 */
export async function receiveTransfer(
  ctx: StaffContext,
  id: string,
  input: ReceiveTransferInput,
  key: string,
) {
  if (!canReceiveTransfers(ctx)) throw forbidden();
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-transfer-receive", key, { id, input }, async () => {
      const s = await lockTransfer(tx, ctx, id, "to", ["in_transit"], input.version);
      const lines = await linesOf(tx, id);
      const problems = lines.flatMap((l) => {
        const got = input.received[l.id];
        const path = `received.${l.id}`;
        if (got === undefined) return [{ path, message: "Enter how many arrived" }];
        return got > l.quantity ? [{ path, message: `Only ${l.quantity} were sent` }] : [];
      });
      if (problems.length || Object.keys(input.received).length !== lines.length) {
        throw new DomainError(422, "VALIDATION", "Some fields are invalid.", problems);
      }
      const got = lines.map((l) => ({ ...l, received: input.received[l.id]! }));
      const short = units(lines) - got.reduce((n, l) => n + l.received, 0);
      if (short > 0 && (input.note?.length ?? 0) < 3) {
        throw invalid("note", "Say what happened to the missing units");
      }
      for (const l of got) {
        await tx
          .update(stockTransferLine)
          .set({ receivedQuantity: l.received })
          .where(eq(stockTransferLine.id, l.id));
      }
      const [next] = await tx
        .update(stockTransfer)
        .set({
          status: "received",
          closedOn: businessDate(new Date()),
          closedBy: ctx.user.id,
          closeNote: input.note,
          version: s.version + 1,
        })
        .where(eq(stockTransfer.id, id))
        .returning();
      const costs = await costsOf(tx, id);
      await postStock(
        tx,
        ctx,
        got
          .filter((l) => l.received > 0)
          .map((l) => ({
            branchId: s.toBranchId,
            productId: l.productId,
            batchId: l.batchId,
            type: "transfer_in",
            quantity: l.received,
            unitCost: costs.get(l.batchId)!,
            transferId: id,
          })),
      );
      await audit(
        tx,
        ctx,
        "transfer.received",
        "stock_transfer",
        id,
        { refNo: s.refNo, units: units(lines) - short, missing: short, note: input.note },
        s.toBranchId,
      );
      return resultOf(next!);
    }),
  );
}

/** Cancel before it is received. Units already on the way go back to where they came from. */
export async function cancelTransfer(
  ctx: StaffContext,
  id: string,
  input: CancelTransferInput,
  key: string,
) {
  if (!canCreateTransfers(ctx)) throw forbidden();
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "stock-transfer-cancel", key, { id, input }, async () => {
      const s = await lockTransfer(tx, ctx, id, "from", ["pending", "in_transit"], input.version);
      const [next] = await tx
        .update(stockTransfer)
        .set({
          status: "cancelled",
          closedOn: businessDate(new Date()),
          closedBy: ctx.user.id,
          closeNote: input.note,
          version: s.version + 1,
        })
        .where(eq(stockTransfer.id, id))
        .returning();
      const lines = await linesOf(tx, id);
      if (s.status === "in_transit") {
        const costs = await costsOf(tx, id);
        await postStock(
          tx,
          ctx,
          lines.map((l) => ({
            branchId: s.fromBranchId,
            productId: l.productId,
            batchId: l.batchId,
            type: "transfer_return",
            quantity: l.quantity,
            unitCost: costs.get(l.batchId)!,
            transferId: id,
          })),
        );
      }
      await audit(
        tx,
        ctx,
        "transfer.cancelled",
        "stock_transfer",
        id,
        {
          refNo: s.refNo,
          wasSent: s.status === "in_transit",
          units: units(lines),
          note: input.note,
        },
        s.fromBranchId,
      );
      return resultOf(next!);
    }),
  );
}

async function costsOf(tx: Tx, id: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ id: string; cost: string }>(
    sql`select b.id, b.unit_cost::text cost from batch b join stock_transfer_line l on l.batch_id = b.id where l.transfer_id = ${id}`,
  );
  return new Map(rows.map((r) => [r.id, Number(r.cost)]));
}
