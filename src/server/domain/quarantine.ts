import "server-only";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { businessDate } from "@/lib/dates";
import { productLabel } from "@/lib/products";
import { expiryState, type ExpiryState } from "@/lib/stock";
import type { QuarantineInput, QuarantineQuery } from "@/lib/validation/returns";
import { AuthError, type StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { batch, stockHold } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { audit, invalid, like } from "@/server/domain/records";
import { expiryAlertDays } from "@/server/domain/settings";
import { idempotent, postStock } from "@/server/domain/stock";

export const canReleaseStock = (ctx: StaffContext) => ctx.permissions.has("stock.release");
export const canViewQuarantine = (ctx: StaffContext) =>
  ctx.permissions.has("stock.view") || canReleaseStock(ctx);

const forbidden = () => new AuthError(403, "FORBIDDEN", "You do not have permission to do that.");

export type HeldLot = {
  branchId: string;
  branchName: string;
  batchId: string;
  productId: string;
  productName: string;
  sku: string;
  unitName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  expiry: ExpiryState;
  /** Stock units held now. */
  quantity: number;
  /** Business date of the last return into it. */
  since: string;
  /** Returns it came from, newest first, e.g. "SR2026/0004, SR2026/0002". */
  refs: string;
};

export type HoldEvent = {
  id: string;
  date: string;
  type: "sale_return" | "release" | "write_off";
  branchName: string;
  productName: string;
  unitName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  /** Signed: into quarantine is positive. */
  quantity: number;
  refNo: string | null;
  saleReturnId: string | null;
  reason: string | null;
  byName: string;
};

function filters(ctx: StaffContext, q: QuarantineQuery, today: string): SQL {
  const ids = ctx.branches.map((b) => b.id).filter((id) => !q.branch || id === q.branch);
  const where: SQL[] = [
    sql`h.organization_id = ${ctx.organization.id}`,
    ids.length
      ? sql`h.branch_id in (${sql.join(
          ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql`false`,
  ];
  if (q.expiry === "expired") where.push(sql`b.expiry_date <= ${today}::date`);
  if (q.expiry === "ok") where.push(sql`(b.expiry_date is null or b.expiry_date > ${today}::date)`);
  if (q.q) {
    const text = like(q.q);
    where.push(
      sql`(p.name ilike ${text} or p.generic_name ilike ${text} or p.sku ilike ${text} or b.lot_number ilike ${text}
        or exists (select 1 from sale_return r where r.id = h.sale_return_id and r.ref_no ilike ${text})
        or exists (select 1 from product_barcode k where k.product_id = p.id and k.code ilike ${text}))`,
    );
  }
  return sql.join(where, sql` and `);
}

const FROM = sql`from stock_hold h
  join batch b on b.id = h.batch_id
  join product p on p.id = h.product_id
  join unit u on u.id = p.unit_id
  join branch l on l.id = h.branch_id`;

/** D97/D108: the returned units held out of sale, per location and lot. */
export async function listHeld(
  ctx: StaffContext,
  q: QuarantineQuery,
  opts: { all?: boolean } = {},
): Promise<{ items: HeldLot[]; total: number; units: number; page: number; pageSize: number }> {
  if (!canViewQuarantine(ctx)) throw forbidden();
  const today = businessDate(new Date());
  const soonDays = await expiryAlertDays(ctx.organization.id);
  // A search by return number keeps the whole lot, so the quantity shown is what is really held.
  const lots = sql`
    select h.branch_id, h.batch_id, l.name branch_name, p.id product_id, p.name, p.strength, p.sku,
      u.name unit_name, b.lot_number, b.expiry_date,
      (select sum(x.quantity) from stock_hold x where x.batch_id = h.batch_id and x.branch_id = h.branch_id) held,
      max(h.business_date) filter (where h.type = 'sale_return') since,
      (select string_agg(r.ref_no, ', ' order by r.created_at desc) from stock_hold x join sale_return r on r.id = x.sale_return_id
        where x.batch_id = h.batch_id and x.branch_id = h.branch_id) refs
    ${FROM} where ${filters(ctx, q, today)}
    group by h.branch_id, h.batch_id, l.name, p.id, p.name, p.strength, p.sku, u.name, b.lot_number, b.expiry_date`;
  const by = {
    product: sql`lower(name)`,
    lot: sql`lower(lot_number)`,
    expiry: sql`expiry_date`,
    location: sql`lower(branch_name)`,
    quantity: sql`held`,
    date: sql`since`,
  }[q.sort];
  const db = getDb();
  const [rows, [sum]] = await Promise.all([
    db.execute<{
      branch_id: string;
      batch_id: string;
      branch_name: string;
      product_id: string;
      name: string;
      strength: string | null;
      sku: string;
      unit_name: string;
      lot_number: string | null;
      expiry_date: string | null;
      held: string;
      since: string;
      refs: string;
    }>(sql`select branch_id, batch_id, branch_name, product_id, name, strength, sku, unit_name, lot_number,
        expiry_date::text expiry_date, held::text held, since::text since, refs
      from (${lots}) t where held > 0
      order by ${by} ${sql.raw(q.dir)} nulls last, lower(name), batch_id, branch_id
      ${opts.all ? sql`limit 20000` : sql`limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`}`),
    db.execute<{ n: string; units: string }>(
      sql`select count(*)::text n, coalesce(sum(held), 0)::text units from (${lots}) t where held > 0`,
    ),
  ]);
  return {
    items: rows.map((r) => ({
      branchId: r.branch_id,
      branchName: r.branch_name,
      batchId: r.batch_id,
      productId: r.product_id,
      productName: productLabel({ name: r.name, strength: r.strength }),
      sku: r.sku,
      unitName: r.unit_name,
      lotNumber: r.lot_number,
      expiryDate: r.expiry_date,
      expiry: expiryState(r.expiry_date, today, soonDays),
      quantity: Number(r.held),
      since: r.since,
      refs: r.refs,
    })),
    total: Number(sum?.n ?? 0),
    units: Number(sum?.units ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Everything that went into quarantine and out of it, with who and why. */
export async function listHoldEvents(
  ctx: StaffContext,
  q: QuarantineQuery,
  opts: { all?: boolean } = {},
): Promise<{ items: HoldEvent[]; total: number; page: number; pageSize: number }> {
  if (!canViewQuarantine(ctx)) throw forbidden();
  const today = businessDate(new Date());
  const by = {
    product: sql`lower(p.name)`,
    lot: sql`lower(b.lot_number)`,
    expiry: sql`b.expiry_date`,
    location: sql`lower(l.name)`,
    quantity: sql`h.quantity`,
    date: sql`h.id`,
  }[q.sort];
  const where = filters(ctx, q, today);
  const db = getDb();
  const [rows, [sum]] = await Promise.all([
    db.execute<{
      id: string;
      date: string;
      type: HoldEvent["type"];
      branch_name: string;
      name: string;
      strength: string | null;
      unit_name: string;
      lot_number: string | null;
      expiry_date: string | null;
      quantity: number;
      ref_no: string | null;
      sale_return_id: string | null;
      note: string | null;
      by_name: string;
    }>(sql`select h.id::text id, h.business_date::text date, h.type, l.name branch_name, p.name, p.strength,
        u.name unit_name, b.lot_number, b.expiry_date::text expiry_date, h.quantity,
        (select r.ref_no from sale_return r where r.id = h.sale_return_id) ref_no, h.sale_return_id, h.note,
        (select w.name from "user" w where w.id = h.actor_user_id) by_name
      ${FROM} where ${where}
      order by ${by} ${sql.raw(q.dir)} nulls last, h.id desc
      ${opts.all ? sql`limit 20000` : sql`limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`}`),
    db.execute<{ n: string }>(sql`select count(*)::text n ${FROM} where ${where}`),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.id,
      date: r.date,
      type: r.type,
      branchName: r.branch_name,
      productName: productLabel({ name: r.name, strength: r.strength }),
      unitName: r.unit_name,
      lotNumber: r.lot_number,
      expiryDate: r.expiry_date,
      quantity: r.quantity,
      refNo: r.ref_no,
      saleReturnId: r.sale_return_id,
      reason: r.type === "sale_return" ? null : r.note,
      byName: r.by_name,
    })),
    total: Number(sum?.n ?? 0),
    page: q.page,
    pageSize: q.pageSize,
  };
}

export type QuarantineResult = { batchId: string; branchId: string; held: number };

/**
 * D108: take held units out of quarantine: back to the shelf (the same lot, sellable again) or
 * written off. An expired lot can only be written off. The lot's row is locked, so two people
 * cannot take the same units; the database refuses a quarantine below zero at commit.
 */
export async function resolveHeld(
  ctx: StaffContext,
  input: QuarantineInput,
  key: string,
): Promise<{ result: QuarantineResult; replayed: boolean }> {
  if (!canReleaseStock(ctx)) throw forbidden();
  const org = ctx.organization.id;
  const missing = () => new DomainError(404, "NOT_FOUND", "Nothing of this lot is held here.");
  if (!ctx.branches.some((b) => b.id === input.branchId)) throw missing();
  return getDb().transaction((tx) =>
    idempotent(tx, ctx, "quarantine", key, input, async () => {
      const [lot] = await tx
        .select()
        .from(batch)
        .where(and(eq(batch.id, input.batchId), eq(batch.organizationId, org)))
        .for("update");
      const [sum] = lot
        ? await tx
            .select({ held: sql<string>`coalesce(sum(${stockHold.quantity}), 0)::text` })
            .from(stockHold)
            .where(and(eq(stockHold.batchId, lot.id), eq(stockHold.branchId, input.branchId)))
        : [];
      const held = Number(sum?.held ?? 0);
      if (!lot || held === 0) throw missing();
      if (input.quantity > held) throw invalid("quantity", `Only ${held} are held`);
      const today = businessDate(new Date());
      const release = input.action === "release";
      if (release && expiryState(lot.expiryDate, today) === "expired") {
        throw new DomainError(
          409,
          "LOT_EXPIRED",
          "This lot has expired, so it cannot go back on the shelf. Write it off instead.",
        );
      }
      await tx.insert(stockHold).values({
        organizationId: org,
        branchId: input.branchId,
        productId: lot.productId,
        batchId: lot.id,
        type: input.action,
        quantity: -input.quantity,
        businessDate: today,
        note: input.reason,
        actorUserId: ctx.user.id,
      });
      if (release) {
        await postStock(tx, ctx, [
          {
            branchId: input.branchId,
            productId: lot.productId,
            batchId: lot.id,
            type: "return_release",
            quantity: input.quantity,
            unitCost: lot.unitCost,
            note: input.reason,
          },
        ]);
      }
      await audit(
        tx,
        ctx,
        release ? "stock.released" : "stock.written_off",
        "batch",
        lot.id,
        {
          productId: lot.productId,
          lotNumber: lot.lotNumber,
          quantity: input.quantity,
          unitCost: lot.unitCost,
          reason: input.reason,
        },
        input.branchId,
      );
      return { batchId: lot.id, branchId: input.branchId, held: held - input.quantity };
    }),
  );
}
