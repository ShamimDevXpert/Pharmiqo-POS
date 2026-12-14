import "server-only";
import { and, asc, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type {
  CategoryInput,
  CategoryListQuery,
  UpdateCategoryInput,
} from "@/lib/validation/catalog";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, category } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type Category = {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  updatedAt: string;
};

const toCategory = (r: typeof category.$inferSelect): Category => ({
  id: r.id,
  name: r.name,
  code: r.code,
  description: r.description,
  updatedAt: r.updatedAt.toISOString(),
});

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listCategories(
  ctx: StaffContext,
  q: CategoryListQuery,
  opts: { all?: boolean } = {},
) {
  const db = getDb();
  const where: SQL[] = [eq(category.organizationId, ctx.organization.id)];
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(category.name, like),
        ilike(category.code, like),
        ilike(category.description, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    name: sql`lower(${category.name})`,
    code: sql`lower(coalesce(${category.code}, ''))`,
  }[q.sort];
  const query = db
    .select()
    .from(category)
    .where(and(...where))
    .orderBy(dir(sortCol), asc(category.id));
  const rows = opts.all
    ? await query.limit(10000)
    : await query.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(category)
    .where(and(...where));
  return { items: rows.map(toCategory), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getCategory(ctx: StaffContext, id: string): Promise<Category> {
  const [r] = await getDb()
    .select()
    .from(category)
    .where(and(eq(category.id, id), eq(category.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Category not found.");
  return toCategory(r);
}

function violated(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === constraint) return true;
  return e?.cause ? violated(e.cause, constraint) : false;
}
function mapUnique(err: unknown): never {
  if (violated(err, "category_org_name_uq")) {
    throw new DomainError(409, "CATEGORY_NAME_TAKEN", "A category with this name already exists.", [
      { path: "name", message: "This name is already used" },
    ]);
  }
  if (violated(err, "category_org_code_uq")) {
    throw new DomainError(409, "CATEGORY_CODE_TAKEN", "This category code is already used.", [
      { path: "code", message: "This code is already used" },
    ]);
  }
  throw err;
}

const FIELDS = ["name", "code", "description"] as const;
const values = (i: CategoryInput) => ({ name: i.name, code: i.code, description: i.description });

export async function createCategory(ctx: StaffContext, input: CategoryInput): Promise<Category> {
  try {
    return await getDb().transaction(async (tx) => {
      const [r] = await tx
        .insert(category)
        .values({ organizationId: ctx.organization.id, ...values(input) })
        .returning();
      if (!r) throw new Error("Category insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "category.created",
        entityType: "category",
        entityId: r.id,
        data: { name: r.name },
      });
      return toCategory(r);
    });
  } catch (err) {
    mapUnique(err);
  }
}

export async function updateCategory(
  ctx: StaffContext,
  id: string,
  input: UpdateCategoryInput,
): Promise<Category> {
  const current = await getCategory(ctx, id);
  const next = values(input);
  try {
    return await getDb().transaction(async (tx) => {
      const [r] = await tx
        .update(category)
        .set(next)
        .where(
          and(
            eq(category.id, id),
            eq(category.organizationId, ctx.organization.id),
            sql`date_trunc('milliseconds', ${category.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning();
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this category. Reload and try again.",
        );
      }
      const fields = FIELDS.filter((f) => current[f] !== next[f]);
      if (fields.length) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "category.updated",
          entityType: "category",
          entityId: id,
          data: { fields },
        });
      }
      return toCategory(r);
    });
  } catch (err) {
    mapUnique(err);
  }
}

export async function deleteCategory(ctx: StaffContext, id: string): Promise<void> {
  const current = await getCategory(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(category)
        .where(and(eq(category.id, id), eq(category.organizationId, ctx.organization.id)));
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "category.deleted",
        entityType: "category",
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
        "CATEGORY_IN_USE",
        "Products use this category, so it cannot be deleted.",
      );
    }
    throw err;
  }
}
