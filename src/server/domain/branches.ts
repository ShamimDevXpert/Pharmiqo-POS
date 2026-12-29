import "server-only";
import { and, asc, count, desc, eq, gt, ilike, or, sql, type SQL } from "drizzle-orm";
import type { BranchInput, SettingsListQuery, UpdateBranchInput } from "@/lib/validation/settings";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { branch, cashRegister, invoiceLayout, stockBalance } from "@/server/db/schema";
import { DomainError } from "./errors";
import {
  audit,
  changedFields,
  invalid,
  like,
  stale,
  unchangedSince,
  violates,
  type Tx,
} from "./records";
import { lockSettings } from "./settings";

const cols = {
  id: branch.id,
  code: branch.code,
  name: branch.name,
  nameBn: branch.nameBn,
  address: branch.address,
  phone: branch.phone,
  invoiceLayoutId: branch.invoiceLayoutId,
  invoiceLayoutName: invoiceLayout.name,
  isActive: branch.isActive,
  updatedAt: branch.updatedAt,
};
const from = () =>
  getDb()
    .select(cols)
    .from(branch)
    .leftJoin(invoiceLayout, eq(invoiceLayout.id, branch.invoiceLayoutId));
const out = <T extends { updatedAt: Date }>(r: T) => ({
  ...r,
  updatedAt: r.updatedAt.toISOString(),
});

/** Every location of the business: managing them is not tied to the ones a person works at. */
export async function listBranches(
  ctx: StaffContext,
  q: SettingsListQuery,
  opts: { all?: boolean } = {},
) {
  const where: SQL[] = [eq(branch.organizationId, ctx.organization.id)];
  if (q.q) {
    const text = like(q.q);
    where.push(
      or(
        ilike(branch.code, text),
        ilike(branch.name, text),
        ilike(branch.nameBn, text),
        ilike(branch.address, text),
        ilike(branch.phone, text),
      )!,
    );
  }
  const base = from()
    .where(and(...where))
    .orderBy((q.dir === "desc" ? desc : asc)(sql`lower(${branch.name})`), asc(branch.id));
  const items = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [n] = await getDb()
    .select({ n: count() })
    .from(branch)
    .where(and(...where));
  return { items: items.map(out), total: n?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getBranch(ctx: StaffContext, id: string) {
  const [r] = await from().where(
    and(eq(branch.id, id), eq(branch.organizationId, ctx.organization.id)),
  );
  if (!r) throw new DomainError(404, "NOT_FOUND", "Business location not found.");
  return out(r);
}

function taken(err: unknown): never {
  if (violates(err, "23505", "branch_org_code_uq")) {
    throw new DomainError(409, "CODE_TAKEN", "Another location already has this code.", [
      { path: "code", message: "This code is already used" },
    ]);
  }
  throw err;
}

async function assertLayout(tx: Tx, org: string, id: string | null) {
  if (!id) return;
  const [r] = await tx
    .select({ id: invoiceLayout.id })
    .from(invoiceLayout)
    .where(and(eq(invoiceLayout.id, id), eq(invoiceLayout.organizationId, org)))
    .for("key share");
  if (!r) throw invalid("invoiceLayoutId", "Choose an invoice layout");
}

const values = (i: BranchInput) => ({
  code: i.code,
  name: i.name,
  nameBn: i.nameBn,
  address: i.address,
  phone: i.phone,
  invoiceLayoutId: i.invoiceLayoutId,
});

export async function createBranch(ctx: StaffContext, input: BranchInput) {
  const id = await getDb()
    .transaction(async (tx) => {
      await assertLayout(tx, ctx.organization.id, input.invoiceLayoutId);
      const [r] = await tx
        .insert(branch)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: branch.id });
      if (!r) throw new Error("Location insert failed");
      await audit(tx, ctx, "branch.created", "branch", r.id, {
        code: input.code,
        name: input.name,
      });
      return r.id;
    })
    .catch(taken);
  return getBranch(ctx, id);
}

export async function updateBranch(ctx: StaffContext, id: string, input: UpdateBranchInput) {
  const before = await getBranch(ctx, id);
  const next = values(input);
  await getDb()
    .transaction(async (tx) => {
      await assertLayout(tx, ctx.organization.id, next.invoiceLayoutId);
      const [r] = await tx
        .update(branch)
        .set(next)
        .where(
          and(
            eq(branch.id, id),
            eq(branch.organizationId, ctx.organization.id),
            unchangedSince(branch.updatedAt, input.expectedUpdatedAt),
          ),
        )
        .returning({ id: branch.id });
      if (!r) throw stale();
      const fields = changedFields<typeof next>(
        before,
        next,
        Object.keys(next) as (keyof typeof next)[],
      );
      if (fields.length) await audit(tx, ctx, "branch.updated", "branch", id, { fields });
    })
    .catch(taken);
  return getBranch(ctx, id);
}

const refuse = (code: string, message: string) => new DomainError(409, code, message);

/**
 * A location is never deleted, because its sales and stock history point at it. Turned off, nobody
 * can work there; so it must hold no stock, no open register and
 * no unfinished transfer or adjustment, and one must stay on.
 */
export async function setBranchActive(
  ctx: StaffContext,
  id: string,
  active: boolean,
  expectedUpdatedAt: string,
) {
  const before = await getBranch(ctx, id);
  await getDb().transaction(async (tx) => {
    // Two people turning off the last two locations at once must not both succeed.
    await lockSettings(tx, ctx.organization.id);
    await tx.select({ id: branch.id }).from(branch).where(eq(branch.id, id)).for("update");
    if (!active && before.isActive) {
      const [on] = await tx
        .select({ n: count() })
        .from(branch)
        .where(and(eq(branch.organizationId, ctx.organization.id), eq(branch.isActive, true)));
      if ((on?.n ?? 0) <= 1) {
        throw refuse("LAST_BRANCH", "This is the only active location, so it must stay active.");
      }
      const [open] = await tx
        .select({ n: count() })
        .from(cashRegister)
        .where(and(eq(cashRegister.branchId, id), eq(cashRegister.status, "open")));
      if ((open?.n ?? 0) > 0) {
        throw refuse("REGISTER_OPEN", "A cash register is open at this location. Close it first.");
      }
      const [stock] = await tx
        .select({ n: count() })
        .from(stockBalance)
        .where(and(eq(stockBalance.branchId, id), gt(stockBalance.quantity, 0)));
      if ((stock?.n ?? 0) > 0) {
        throw refuse(
          "STOCK_LEFT",
          "This location still has stock. Sell it, transfer it or return it to the supplier first.",
        );
      }
      const [waiting] = await tx.execute<{ transfers: number; adjustments: number }>(sql`
        select (select count(*)::int from stock_transfer
                  where (from_branch_id = ${id} or to_branch_id = ${id}) and status in ('pending', 'in_transit')) transfers,
               (select count(*)::int from stock_adjustment where branch_id = ${id} and status = 'pending') adjustments`);
      if (waiting!.transfers > 0) {
        throw refuse(
          "TRANSFER_OPEN",
          "A stock transfer from or to this location is not finished. Receive or cancel it first.",
        );
      }
      if (waiting!.adjustments > 0) {
        throw refuse(
          "ADJUSTMENT_OPEN",
          "A stock adjustment of this location waits for approval. Decide on it first.",
        );
      }
    }
    const [r] = await tx
      .update(branch)
      .set({ isActive: active })
      .where(
        and(
          eq(branch.id, id),
          eq(branch.organizationId, ctx.organization.id),
          unchangedSince(branch.updatedAt, expectedUpdatedAt),
        ),
      )
      .returning({ id: branch.id });
    if (!r) throw stale();
    if (before.isActive !== active) {
      await audit(tx, ctx, active ? "branch.activated" : "branch.deactivated", "branch", id, {
        code: before.code,
      });
    }
  });
  return getBranch(ctx, id);
}
