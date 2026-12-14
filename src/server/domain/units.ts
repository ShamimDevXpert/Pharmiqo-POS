import "server-only";
import { and, asc, count, desc, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { UnitInput, UnitListQuery, UpdateUnitInput } from "@/lib/validation/units";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, product, unit } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type Unit = {
  id: string;
  name: string;
  shortName: string;
  allowDecimal: boolean;
  baseUnitId: string | null;
  baseUnitName: string | null;
  baseUnitShortName: string | null;
  baseMultiplier: number | null;
  /** Units defined as a multiple of this one. */
  derivedCount: number;
  updatedAt: string;
};

const base = alias(unit, "base_unit");
const derivedCount = sql<number>`(select count(*)::int from "unit" d where d.base_unit_id = ${unit.id})`;
const cols = {
  id: unit.id,
  name: unit.name,
  shortName: unit.shortName,
  allowDecimal: unit.allowDecimal,
  baseUnitId: unit.baseUnitId,
  baseUnitName: base.name,
  baseUnitShortName: base.shortName,
  baseMultiplier: unit.baseMultiplier,
  derivedCount,
  updatedAt: unit.updatedAt,
};
type Row = Omit<Unit, "updatedAt"> & { updatedAt: Date };
const toUnit = (r: Row): Unit => ({ ...r, updatedAt: r.updatedAt.toISOString() });

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listUnits(ctx: StaffContext, q: UnitListQuery, opts: { all?: boolean } = {}) {
  const db = getDb();
  const where: SQL[] = [eq(unit.organizationId, ctx.organization.id)];
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(or(ilike(unit.name, like), ilike(unit.shortName, like))!);
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = { name: sql`lower(${unit.name})`, shortName: sql`lower(${unit.shortName})` }[
    q.sort
  ];
  const query = db
    .select(cols)
    .from(unit)
    .leftJoin(base, eq(base.id, unit.baseUnitId))
    .where(and(...where))
    .orderBy(dir(sortCol), asc(unit.id));
  const rows = opts.all
    ? await query.limit(10000)
    : await query.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(unit)
    .where(and(...where));
  return { items: rows.map(toUnit), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getUnit(ctx: StaffContext, id: string): Promise<Unit> {
  const [r] = await getDb()
    .select(cols)
    .from(unit)
    .leftJoin(base, eq(base.id, unit.baseUnitId))
    .where(and(eq(unit.id, id), eq(unit.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Unit not found.");
  return toUnit(r);
}

/** Plain units that can serve as a base (optionally excluding the unit being edited). */
export async function baseUnitOptions(ctx: StaffContext, exceptId?: string) {
  return getDb()
    .select({ id: unit.id, name: unit.name, shortName: unit.shortName })
    .from(unit)
    .where(
      and(
        eq(unit.organizationId, ctx.organization.id),
        isNull(unit.baseUnitId),
        ...(exceptId ? [ne(unit.id, exceptId)] : []),
      ),
    )
    .orderBy(asc(sql`lower(${unit.name})`));
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
const invalid = (path: string, message: string) =>
  new DomainError(422, "VALIDATION", "Some fields are invalid.", [{ path, message }]);

/** The base must be a plain unit of this organization (no chains), locked against concurrent change. */
async function assertBase(tx: Tx, ctx: StaffContext, baseUnitId: string | null, selfId?: string) {
  if (!baseUnitId) return;
  if (baseUnitId === selfId) throw invalid("baseUnitId", "A unit cannot be based on itself");
  const [b] = await tx
    .select({ id: unit.id, baseUnitId: unit.baseUnitId })
    .from(unit)
    .where(and(eq(unit.id, baseUnitId), eq(unit.organizationId, ctx.organization.id)))
    .for("update");
  if (!b) throw invalid("baseUnitId", "Choose a base unit");
  if (b.baseUnitId) {
    throw invalid("baseUnitId", "The base unit is itself a multiple of another unit");
  }
}

function nameTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === "unit_org_name_uq") return true;
  return e?.cause ? nameTaken(e.cause) : false;
}
const TAKEN = () =>
  new DomainError(409, "UNIT_NAME_TAKEN", "A unit with this name already exists.", [
    { path: "name", message: "This name is already used" },
  ]);

const values = (input: UnitInput) => ({
  name: input.name,
  shortName: input.shortName,
  allowDecimal: input.allowDecimal,
  baseUnitId: input.baseUnitId,
  baseMultiplier: input.baseMultiplier,
});
const FIELDS = ["name", "shortName", "allowDecimal", "baseUnitId", "baseMultiplier"] as const;

export async function createUnit(ctx: StaffContext, input: UnitInput): Promise<Unit> {
  try {
    const id = await getDb().transaction(async (tx) => {
      await assertBase(tx, ctx, input.baseUnitId);
      const [r] = await tx
        .insert(unit)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning({ id: unit.id });
      if (!r) throw new Error("Unit insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "unit.created",
        entityType: "unit",
        entityId: r.id,
        data: { name: input.name, baseMultiplier: input.baseMultiplier },
      });
      return r.id;
    });
    return await getUnit(ctx, id);
  } catch (err) {
    if (nameTaken(err)) throw TAKEN();
    throw err;
  }
}

export async function updateUnit(ctx: StaffContext, id: string, input: UpdateUnitInput) {
  const current = await getUnit(ctx, id);
  const next = values(input);
  try {
    await getDb().transaction(async (tx) => {
      // Lock this unit first so "has derived units" cannot change underneath us.
      await tx.select({ id: unit.id }).from(unit).where(eq(unit.id, id)).for("update");
      if (next.baseUnitId) {
        const [d] = await tx.select({ n: count() }).from(unit).where(eq(unit.baseUnitId, id));
        if ((d?.n ?? 0) > 0) {
          throw invalid(
            "baseUnitId",
            "Other units are based on this unit, so it cannot become a multiple",
          );
        }
        const [used] = await tx.select({ n: count() }).from(product).where(eq(product.unitId, id));
        if ((used?.n ?? 0) > 0) {
          throw invalid(
            "baseUnitId",
            "Products are stocked in this unit, so it cannot become a multiple",
          );
        }
      }
      await assertBase(tx, ctx, next.baseUnitId, id);
      const [r] = await tx
        .update(unit)
        .set(next)
        .where(
          and(
            eq(unit.id, id),
            eq(unit.organizationId, ctx.organization.id),
            sql`date_trunc('milliseconds', ${unit.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: unit.id });
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this unit. Reload and try again.",
        );
      }
      const fields = FIELDS.filter((f) => current[f] !== next[f]);
      if (fields.length) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "unit.updated",
          entityType: "unit",
          entityId: id,
          data: {
            fields,
            ...(fields.includes("baseMultiplier")
              ? { baseMultiplier: { from: current.baseMultiplier, to: next.baseMultiplier } }
              : {}),
          },
        });
      }
    });
  } catch (err) {
    if (nameTaken(err)) throw TAKEN();
    throw err;
  }
  return getUnit(ctx, id);
}

export async function deleteUnit(ctx: StaffContext, id: string) {
  const current = await getUnit(ctx, id);
  const inUse = () =>
    new DomainError(409, "UNIT_IN_USE", "This unit is in use and cannot be deleted.");
  if (current.derivedCount > 0) throw inUse();
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(unit)
        .where(and(eq(unit.id, id), eq(unit.organizationId, ctx.organization.id)));
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "unit.deleted",
        entityType: "unit",
        entityId: id,
        data: { name: current.name },
      });
    });
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "23503" || e?.cause?.code === "23503") throw inUse();
    throw err;
  }
}
