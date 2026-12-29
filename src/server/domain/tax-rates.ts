import "server-only";
import { and, asc, count, desc, eq, ilike, sql, type SQL } from "drizzle-orm";
import type {
  SettingsListQuery,
  TaxRateInput,
  UpdateTaxRateInput,
} from "@/lib/validation/settings";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { businessSetting, taxRate } from "@/server/db/schema";
import { DomainError } from "./errors";
import { audit, changedFields, like, stale, unchangedSince, violates } from "./records";
import { lockSettings } from "./settings";

const cols = {
  id: taxRate.id,
  name: taxRate.name,
  rateBp: taxRate.rateBp,
  isActive: taxRate.isActive,
  isDefault: sql<boolean>`(${businessSetting.defaultTaxId} is not distinct from ${taxRate.id})`,
  updatedAt: taxRate.updatedAt,
};
const from = () =>
  getDb()
    .select(cols)
    .from(taxRate)
    .innerJoin(businessSetting, eq(businessSetting.organizationId, taxRate.organizationId));

export async function listTaxRates(
  ctx: StaffContext,
  q: SettingsListQuery,
  opts: { all?: boolean } = {},
) {
  const where: SQL[] = [eq(taxRate.organizationId, ctx.organization.id)];
  if (q.q) where.push(ilike(taxRate.name, like(q.q)));
  const base = from()
    .where(and(...where))
    .orderBy((q.dir === "desc" ? desc : asc)(sql`lower(${taxRate.name})`), asc(taxRate.id));
  const items = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [n] = await getDb()
    .select({ n: count() })
    .from(taxRate)
    .where(and(...where));
  return { items: items.map(out), total: n?.n ?? 0, page: q.page, pageSize: q.pageSize };
}
const out = <T extends { updatedAt: Date }>(r: T) => ({
  ...r,
  updatedAt: r.updatedAt.toISOString(),
});

export async function getTaxRate(ctx: StaffContext, id: string) {
  const [r] = await from().where(
    and(eq(taxRate.id, id), eq(taxRate.organizationId, ctx.organization.id)),
  );
  if (!r) throw new DomainError(404, "NOT_FOUND", "Tax rate not found.");
  return out(r);
}

function taken(err: unknown): never {
  if (violates(err, "23505", "tax_rate_org_name_uq")) {
    throw new DomainError(409, "NAME_TAKEN", "A tax rate with this name already exists.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  throw err;
}

const values = (i: TaxRateInput) => ({
  name: i.name,
  rateBp: i.ratePercent,
  isActive: i.isActive,
});

export async function createTaxRate(ctx: StaffContext, input: TaxRateInput) {
  const id = await getDb()
    .transaction(async (tx) => {
      const [r] = await tx
        .insert(taxRate)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: taxRate.id });
      if (!r) throw new Error("Tax rate insert failed");
      await audit(tx, ctx, "tax_rate.created", "tax_rate", r.id, values(input));
      return r.id;
    })
    .catch(taken);
  return getTaxRate(ctx, id);
}

const isDefault = () =>
  new DomainError(
    409,
    "TAX_IS_DEFAULT",
    "New sales start with this tax. Choose another one in Business settings first.",
  );

/** Sales and purchases keep a copy of the name and rate, so a change here never alters them. */
export async function updateTaxRate(ctx: StaffContext, id: string, input: UpdateTaxRateInput) {
  const before = await getTaxRate(ctx, id);
  const next = values(input);
  await getDb()
    .transaction(async (tx) => {
      const settings = await lockSettings(tx, ctx.organization.id);
      if (!next.isActive && settings.defaultTaxId === id) throw isDefault();
      const [r] = await tx
        .update(taxRate)
        .set(next)
        .where(
          and(
            eq(taxRate.id, id),
            eq(taxRate.organizationId, ctx.organization.id),
            unchangedSince(taxRate.updatedAt, input.expectedUpdatedAt),
          ),
        )
        .returning({ id: taxRate.id });
      if (!r) throw stale();
      const fields = changedFields<typeof next>(before, next, ["name", "rateBp", "isActive"]);
      if (fields.length) {
        await audit(tx, ctx, "tax_rate.updated", "tax_rate", id, {
          fields,
          ...(fields.includes("rateBp")
            ? { rateBp: { from: before.rateBp, to: next.rateBp } }
            : {}),
        });
      }
    })
    .catch(taken);
  return getTaxRate(ctx, id);
}

export async function deleteTaxRate(ctx: StaffContext, id: string) {
  const current = await getTaxRate(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      const settings = await lockSettings(tx, ctx.organization.id);
      if (settings.defaultTaxId === id) throw isDefault();
      await tx
        .delete(taxRate)
        .where(and(eq(taxRate.id, id), eq(taxRate.organizationId, ctx.organization.id)));
      await audit(tx, ctx, "tax_rate.deleted", "tax_rate", id, {
        name: current.name,
        rateBp: current.rateBp,
      });
    });
  } catch (err) {
    if (violates(err, "23503")) {
      throw new DomainError(
        409,
        "TAX_IN_USE",
        "This tax is on a sale, saved cart or purchase, so it cannot be deleted. Turn it off instead.",
      );
    }
    throw err;
  }
}
