import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { expiryState, type ExpiryState } from "@/lib/stock";
import type { OpeningStockInput } from "@/lib/validation/stock";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import {
  auditEvent,
  batch,
  branch,
  idempotencyKey,
  product,
  stockBalance,
  stockMovement,
  unit,
} from "@/server/db/schema";
import { expiryAlertDays } from "@/server/domain/settings";
import { DomainError } from "@/server/domain/errors";

export type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type MovementType = (typeof stockMovement.$inferInsert)["type"];

export const canViewStock = (ctx: StaffContext) => ctx.permissions.has("stock.view");
const canSeeCost = (ctx: StaffContext) => ctx.permissions.has("catalog.manage");

function need(ctx: StaffContext, permission: "stock.view" | "stock.opening") {
  if (!ctx.permissions.has(permission)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");
  }
}

function pgCode(err: unknown): { code?: string; constraint?: string } {
  const e = err as {
    code?: string;
    constraint_name?: string;
    cause?: { code?: string; constraint_name?: string };
  };
  return {
    code: e?.code ?? e?.cause?.code,
    constraint: e?.constraint_name ?? e?.cause?.constraint_name,
  };
}

export type StockEntry = {
  branchId: string;
  productId: string;
  batchId: string;
  type: MovementType;
  /** Signed, in stock units. */
  quantity: number;
  unitCost: number;
  note?: string | null;
  /** The document of a `transfer_*` or `adjustment_*` movement. */
  transferId?: string;
  adjustmentId?: string;
};

/**
 * The only writer of stock: appends ledger rows and moves the balances in the caller's
 * transaction. Balances are taken in a fixed order so overlapping postings cannot deadlock;
 * the database refuses a balance below zero.
 */
export async function postStock(tx: Tx, ctx: StaffContext, entries: StockEntry[]): Promise<void> {
  if (!entries.length) return;
  const org = ctx.organization.id;
  const today = businessDate(new Date());
  const ordered = [...entries].sort(
    (a, b) => a.branchId.localeCompare(b.branchId) || a.batchId.localeCompare(b.batchId),
  );
  await tx.insert(stockMovement).values(
    ordered.map((e) => ({
      organizationId: org,
      branchId: e.branchId,
      productId: e.productId,
      batchId: e.batchId,
      type: e.type,
      quantity: e.quantity,
      unitCost: e.unitCost,
      businessDate: today,
      note: e.note ?? null,
      transferId: e.transferId ?? null,
      adjustmentId: e.adjustmentId ?? null,
      actorUserId: ctx.user.id,
    })),
  );
  const short = () =>
    new DomainError(409, "INSUFFICIENT_STOCK", "There is not enough stock for this.");
  for (const e of ordered) {
    try {
      // A savepoint, so that a refused balance does not poison the caller's transaction.
      await tx.transaction(async (sp) => {
        if (e.quantity > 0) {
          await sp
            .insert(stockBalance)
            .values({
              organizationId: org,
              branchId: e.branchId,
              batchId: e.batchId,
              productId: e.productId,
              quantity: e.quantity,
            })
            .onConflictDoUpdate({
              target: [stockBalance.branchId, stockBalance.batchId],
              set: {
                quantity: sql`${stockBalance.quantity} + excluded.quantity`,
                updatedAt: new Date(),
              },
            });
          return;
        }
        // Stock can only leave a balance that exists (PostgreSQL checks an upsert's new row
        // before it looks for the existing one, so a negative upsert would always be refused).
        const taken = await sp
          .update(stockBalance)
          .set({ quantity: sql`${stockBalance.quantity} + ${e.quantity}`, updatedAt: new Date() })
          .where(
            and(
              eq(stockBalance.branchId, e.branchId),
              eq(stockBalance.batchId, e.batchId),
              eq(stockBalance.organizationId, org),
            ),
          )
          .returning({ quantity: stockBalance.quantity });
        if (!taken.length) throw short();
      });
    } catch (err) {
      const pg = pgCode(err);
      if (pg.code === "23514" && pg.constraint === "stock_balance_nonneg") throw short();
      throw err;
    }
  }
}

/**
 * Run `work` once per (organization, scope, key). A retry with the same request returns the
 * stored answer; the same key with a different request is refused. A concurrent duplicate
 * waits on the key row and then sees the first answer.
 */
export async function idempotent<T>(
  tx: Tx,
  ctx: StaffContext,
  scope: string,
  key: string,
  request: unknown,
  work: () => Promise<T>,
): Promise<{ result: T; replayed: boolean }> {
  const org = ctx.organization.id;
  const requestHash = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const [claimed] = await tx
    .insert(idempotencyKey)
    .values({ organizationId: org, scope, key, requestHash, response: {} })
    .onConflictDoNothing()
    .returning({ key: idempotencyKey.key });
  const mine = and(
    eq(idempotencyKey.organizationId, org),
    eq(idempotencyKey.scope, scope),
    eq(idempotencyKey.key, key),
  );
  if (!claimed) {
    const [seen] = await tx.select().from(idempotencyKey).where(mine);
    if (!seen || seen.requestHash !== requestHash) {
      throw new DomainError(
        409,
        "IDEMPOTENCY_KEY_REUSED",
        "This request key was already used for a different request. Reload the page and try again.",
      );
    }
    return { result: seen.response as T, replayed: true };
  }
  const result = await work();
  await tx.update(idempotencyKey).set({ response: result }).where(mine);
  return { result, replayed: false };
}

export type OpeningResult = {
  productId: string;
  branchId: string;
  batches: { id: string; quantity: number }[];
};

/** D01 §4.6 opening stock: each line becomes a batch with its lot, expiry and cost (D36). */
export async function addOpeningStock(
  ctx: StaffContext,
  productId: string,
  input: OpeningStockInput,
  key: string,
): Promise<{ result: OpeningResult; replayed: boolean }> {
  need(ctx, "stock.opening");
  const org = ctx.organization.id;
  if (!ctx.branches.some((b) => b.id === input.branchId)) {
    throw new DomainError(422, "VALIDATION", "Some fields are invalid.", [
      { path: "branchId", message: "Choose a business location you work in" },
    ]);
  }
  return getDb().transaction(async (tx) => {
    // Locks the product against a concurrent change of its stock unit.
    const [p] = await tx
      .select({ id: product.id, isActive: product.isActive })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.organizationId, org)))
      .for("share");
    if (!p) throw new DomainError(404, "NOT_FOUND", "Product not found.");
    if (!p.isActive) {
      throw new DomainError(409, "PRODUCT_INACTIVE", "Activate the product before adding stock.");
    }
    return idempotent(tx, ctx, "opening-stock", key, { productId, input }, async () => {
      const created = await tx
        .insert(batch)
        .values(
          input.lines.map((l) => ({
            organizationId: org,
            productId,
            lotNumber: l.lotNumber,
            expiryDate: l.expiryDate,
            unitCost: l.unitCost,
            source: "opening" as const,
            createdBy: ctx.user.id,
          })),
        )
        .returning({ id: batch.id });
      const batches = input.lines.map((l, i) => ({ id: created[i]!.id, quantity: l.quantity }));
      await postStock(
        tx,
        ctx,
        input.lines.map((l, i) => ({
          branchId: input.branchId,
          productId,
          batchId: created[i]!.id,
          type: "opening" as const,
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      );
      await tx.insert(auditEvent).values({
        organizationId: org,
        branchId: input.branchId,
        actorUserId: ctx.user.id,
        action: "stock.opening_added",
        entityType: "product",
        entityId: productId,
        data: { batches },
      });
      return { productId, branchId: input.branchId, batches };
    });
  });
}

/** D37: undo an opening stock line while nothing else has touched its batch. */
export async function reverseOpeningStock(ctx: StaffContext, batchId: string): Promise<void> {
  need(ctx, "stock.opening");
  const org = ctx.organization.id;
  await getDb().transaction(async (tx) => {
    // The balance row is the lock: every other posting to this batch has to pass it.
    const [held] = await tx
      .select({
        branchId: stockBalance.branchId,
        productId: stockBalance.productId,
        quantity: stockBalance.quantity,
        source: batch.source,
        unitCost: batch.unitCost,
      })
      .from(stockBalance)
      .innerJoin(batch, eq(batch.id, stockBalance.batchId))
      .where(and(eq(stockBalance.batchId, batchId), eq(stockBalance.organizationId, org)))
      .for("update", { of: stockBalance });
    if (!held || !ctx.branches.some((b) => b.id === held.branchId)) {
      throw new DomainError(404, "NOT_FOUND", "Stock entry not found.");
    }
    const moves = await tx
      .select({ type: stockMovement.type, quantity: stockMovement.quantity })
      .from(stockMovement)
      .where(eq(stockMovement.batchId, batchId));
    const untouched =
      held.source === "opening" &&
      moves.length === 1 &&
      moves[0]!.type === "opening" &&
      moves[0]!.quantity === held.quantity;
    if (!untouched) {
      throw new DomainError(
        409,
        "STOCK_ALREADY_USED",
        "This stock has already been used or reversed, so it cannot be reversed.",
      );
    }
    await postStock(tx, ctx, [
      {
        branchId: held.branchId,
        productId: held.productId,
        batchId,
        type: "opening_reversal",
        quantity: -held.quantity,
        unitCost: held.unitCost,
      },
    ]);
    await tx.insert(auditEvent).values({
      organizationId: org,
      branchId: held.branchId,
      actorUserId: ctx.user.id,
      action: "stock.opening_reversed",
      entityType: "product",
      entityId: held.productId,
      data: { batchId, quantity: held.quantity },
    });
  });
}

export type StockBatch = {
  id: string;
  branchId: string;
  branchName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  quantity: number;
  /** Poisha per stock unit; null when the caller may not see cost. */
  unitCost: number | null;
  source: MovementType;
  receivedOn: string;
  /** Opening stock that nothing else has touched, and the caller may reverse. */
  reversible: boolean;
};

export type ProductStock = {
  productId: string;
  unitShortName: string;
  costVisible: boolean;
  total: number;
  /** `onTheWay` = units of transfers sent to it and not received yet; not part of any quantity. */
  branches: { id: string; name: string; quantity: number; onTheWay: number }[];
  /** Batches with stock, first to expire first (the order they should be sold in). */
  batches: StockBatch[];
};

/** Stock of one product at the branches the caller works in. */
export async function productStock(ctx: StaffContext, productId: string): Promise<ProductStock> {
  need(ctx, "stock.view");
  const org = ctx.organization.id;
  const db = getDb();
  const [p] = await db
    .select({ id: product.id, unitShortName: unit.shortName })
    .from(product)
    .innerJoin(unit, eq(unit.id, product.unitId))
    .where(and(eq(product.id, productId), eq(product.organizationId, org)));
  if (!p) throw new DomainError(404, "NOT_FOUND", "Product not found.");
  const branchIds = ctx.branches.map((b) => b.id);
  const rows = branchIds.length
    ? await db
        .select({
          id: batch.id,
          branchId: stockBalance.branchId,
          branchName: branch.name,
          lotNumber: batch.lotNumber,
          expiryDate: batch.expiryDate,
          quantity: stockBalance.quantity,
          unitCost: batch.unitCost,
          source: batch.source,
          createdAt: batch.createdAt,
          moves: sql<number>`(select count(*)::int from ${stockMovement} where ${stockMovement.batchId} = ${batch.id})`,
        })
        .from(stockBalance)
        .innerJoin(batch, eq(batch.id, stockBalance.batchId))
        .innerJoin(branch, eq(branch.id, stockBalance.branchId))
        .where(
          and(
            eq(stockBalance.organizationId, org),
            eq(stockBalance.productId, productId),
            inArray(stockBalance.branchId, branchIds),
            gt(stockBalance.quantity, 0),
          ),
        )
        .orderBy(sql`${batch.expiryDate} asc nulls last`, asc(batch.createdAt), asc(batch.id))
    : [];
  const coming = new Map(
    (
      await db.execute<{ id: string; units: string }>(sql`
        select s.to_branch_id id, sum(l.quantity)::text units
        from stock_transfer s join stock_transfer_line l on l.transfer_id = s.id
        where s.organization_id = ${org} and s.status = 'in_transit' and l.product_id = ${productId}
        group by s.to_branch_id`)
    ).map((r) => [r.id, Number(r.units)]),
  );
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(org);
  const costVisible = canSeeCost(ctx);
  const mayReverse = ctx.permissions.has("stock.opening");
  const perBranch = new Map<string, number>();
  for (const r of rows) perBranch.set(r.branchId, (perBranch.get(r.branchId) ?? 0) + r.quantity);
  return {
    productId,
    unitShortName: p.unitShortName,
    costVisible,
    total: rows.reduce((n, r) => n + r.quantity, 0),
    branches: ctx.branches.map((b) => ({
      id: b.id,
      name: b.name,
      quantity: perBranch.get(b.id) ?? 0,
      onTheWay: coming.get(b.id) ?? 0,
    })),
    batches: rows.map((r) => ({
      id: r.id,
      branchId: r.branchId,
      branchName: r.branchName,
      lotNumber: r.lotNumber,
      expiryDate: r.expiryDate,
      expiry: expiryState(r.expiryDate, today, soonDays),
      quantity: r.quantity,
      unitCost: costVisible ? r.unitCost : null,
      source: r.source,
      receivedOn: businessDate(r.createdAt),
      reversible: mayReverse && r.source === "opening" && r.moves === 1,
    })),
  };
}

/** Quantity on hand at one branch for each of `productIds` (missing = 0). */
export async function stockAtBranch(
  ctx: StaffContext,
  branchId: string,
  productIds: string[],
): Promise<Map<string, number>> {
  need(ctx, "stock.view");
  const out = new Map<string, number>();
  if (!productIds.length || !ctx.branches.some((b) => b.id === branchId)) return out;
  const rows = await getDb()
    .select({
      productId: stockBalance.productId,
      quantity: sql<number>`sum(${stockBalance.quantity})::int`,
    })
    .from(stockBalance)
    .where(
      and(
        eq(stockBalance.organizationId, ctx.organization.id),
        eq(stockBalance.branchId, branchId),
        inArray(stockBalance.productId, productIds),
      ),
    )
    .groupBy(stockBalance.productId);
  for (const r of rows) out.set(r.productId, r.quantity);
  return out;
}

/** True once any stock has ever moved for the product (its stock unit is then frozen). */
export async function hasStockHistory(tx: Tx, productId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: stockMovement.id })
    .from(stockMovement)
    .where(eq(stockMovement.productId, productId))
    .limit(1);
  return Boolean(row);
}
