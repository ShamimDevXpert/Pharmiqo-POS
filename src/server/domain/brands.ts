import "server-only";
import { and, asc, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { BrandInput, BrandListQuery, UpdateBrandInput } from "@/lib/validation/catalog";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, brand } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type Brand = {
  id: string;
  name: string;
  description: string | null;
  updatedAt: string;
};

const toBrand = (r: typeof brand.$inferSelect): Brand => ({
  id: r.id,
  name: r.name,
  description: r.description,
  updatedAt: r.updatedAt.toISOString(),
});

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listBrands(
  ctx: StaffContext,
  q: BrandListQuery,
  opts: { all?: boolean } = {},
) {
  const db = getDb();
  const where: SQL[] = [eq(brand.organizationId, ctx.organization.id)];
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(or(ilike(brand.name, like), ilike(brand.description, like))!);
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = { name: sql`lower(${brand.name})` }[q.sort];
  const query = db
    .select()
    .from(brand)
    .where(and(...where))
    .orderBy(dir(sortCol), asc(brand.id));
  const rows = opts.all
    ? await query.limit(10000)
    : await query.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(brand)
    .where(and(...where));
  return { items: rows.map(toBrand), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getBrand(ctx: StaffContext, id: string): Promise<Brand> {
  const [r] = await getDb()
    .select()
    .from(brand)
    .where(and(eq(brand.id, id), eq(brand.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Brand not found.");
  return toBrand(r);
}

function violated(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === constraint) return true;
  return e?.cause ? violated(e.cause, constraint) : false;
}
function mapUnique(err: unknown): never {
  if (violated(err, "brand_org_name_uq")) {
    throw new DomainError(409, "BRAND_NAME_TAKEN", "A brand with this name already exists.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  throw err;
}

const FIELDS = ["name", "description"] as const;
const values = (i: BrandInput) => ({ name: i.name, description: i.description });

export async function createBrand(ctx: StaffContext, input: BrandInput): Promise<Brand> {
  try {
    return await getDb().transaction(async (tx) => {
      const [r] = await tx
        .insert(brand)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning();
      if (!r) throw new Error("Brand insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "brand.created",
        entityType: "brand",
        entityId: r.id,
        data: { name: r.name },
      });
      return toBrand(r);
    });
  } catch (err) {
    mapUnique(err);
  }
}

export async function updateBrand(
  ctx: StaffContext,
  id: string,
  input: UpdateBrandInput,
): Promise<Brand> {
  const current = await getBrand(ctx, id);
  const next = values(input);
  try {
    return await getDb().transaction(async (tx) => {
      const [r] = await tx
        .update(brand)
        .set(next)
        .where(
          and(
            eq(brand.id, id),
            eq(brand.organizationId, ctx.organization.id),
            sql`date_trunc('milliseconds', ${brand.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning();
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this brand. Reload and try again.",
        );
      }
      const fields = FIELDS.filter((f) => current[f] !== next[f]);
      if (fields.length) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "brand.updated",
          entityType: "brand",
          entityId: id,
          data: { fields },
        });
      }
      return toBrand(r);
    });
  } catch (err) {
    mapUnique(err);
  }
}

export async function deleteBrand(ctx: StaffContext, id: string): Promise<void> {
  const current = await getBrand(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(brand)
        .where(and(eq(brand.id, id), eq(brand.organizationId, ctx.organization.id)));
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "brand.deleted",
        entityType: "brand",
        entityId: id,
        data: { name: current.name },
      });
    });
  } catch (err) {
    // Products (M03.03) reference categories with ON DELETE RESTRICT.
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "23503" || e?.cause?.code === "23503") {
      throw new DomainError(
        409,
        "BRAND_IN_USE",
        "Products use this brand, so it cannot be deleted.",
      );
    }
    throw err;
  }
}
