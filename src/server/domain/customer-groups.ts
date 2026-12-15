import "server-only";
import { and, asc, count, desc, eq, ilike, sql, type SQL } from "drizzle-orm";
import type {
  CustomerGroupInput,
  CustomerGroupListQuery,
  UpdateCustomerGroupInput,
} from "@/lib/validation/contacts";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, contact, customerGroup } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type CustomerGroup = {
  id: string;
  name: string;
  discountBp: number;
  customerCount: number;
  updatedAt: string;
};

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const customerCount = sql<number>`(select count(*)::int from ${contact} where ${contact.customerGroupId} = ${customerGroup.id})`;

function toGroup(r: {
  id: string;
  name: string;
  discountBp: number;
  customerCount: number;
  updatedAt: Date;
}): CustomerGroup {
  return { ...r, updatedAt: r.updatedAt.toISOString() };
}

const cols = {
  id: customerGroup.id,
  name: customerGroup.name,
  discountBp: customerGroup.discountBp,
  customerCount,
  updatedAt: customerGroup.updatedAt,
};

export async function listCustomerGroups(
  ctx: StaffContext,
  q: CustomerGroupListQuery,
  opts: { all?: boolean } = {},
) {
  const db = getDb();
  const where: SQL[] = [eq(customerGroup.organizationId, ctx.organization.id)];
  if (q.q) where.push(ilike(customerGroup.name, `%${escapeLike(q.q)}%`));
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = { name: sql`lower(${customerGroup.name})`, discount: customerGroup.discountBp }[
    q.sort
  ];
  const base = db
    .select(cols)
    .from(customerGroup)
    .where(and(...where))
    .orderBy(dir(sortCol), asc(customerGroup.id));
  const rows = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(customerGroup)
    .where(and(...where));
  return { items: rows.map(toGroup), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getCustomerGroup(ctx: StaffContext, id: string): Promise<CustomerGroup> {
  const [r] = await getDb()
    .select(cols)
    .from(customerGroup)
    .where(and(eq(customerGroup.id, id), eq(customerGroup.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Customer group not found.");
  return toGroup(r);
}

function nameTaken(err: unknown): boolean {
  const e = err as { code?: string; constraint_name?: string; cause?: unknown };
  if (e?.code === "23505" && e.constraint_name === "customer_group_org_name_uq") return true;
  return e?.cause ? nameTaken(e.cause) : false;
}

const TAKEN = () =>
  new DomainError(409, "GROUP_NAME_TAKEN", "A customer group with this name already exists.", [
    { path: "name", message: "This name is already used" },
  ]);

export async function createCustomerGroup(ctx: StaffContext, input: CustomerGroupInput) {
  try {
    const id = await getDb().transaction(async (tx) => {
      const [r] = await tx
        .insert(customerGroup)
        .values({
          organizationId: ctx.organization.id,
          name: input.name,
          discountBp: input.discountPercent,
        })
        .returning({ id: customerGroup.id });
      if (!r) throw new Error("Customer group insert failed");
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "customer_group.created",
        entityType: "customer_group",
        entityId: r.id,
        data: { discountBp: input.discountPercent },
      });
      return r.id;
    });
    return await getCustomerGroup(ctx, id);
  } catch (err) {
    if (nameTaken(err)) throw TAKEN();
    throw err;
  }
}

export async function updateCustomerGroup(
  ctx: StaffContext,
  id: string,
  input: UpdateCustomerGroupInput,
) {
  const current = await getCustomerGroup(ctx, id);
  try {
    await getDb().transaction(async (tx) => {
      const [r] = await tx
        .update(customerGroup)
        .set({ name: input.name, discountBp: input.discountPercent })
        .where(
          and(
            eq(customerGroup.id, id),
            eq(customerGroup.organizationId, ctx.organization.id),
            sql`date_trunc('milliseconds', ${customerGroup.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: customerGroup.id });
      if (!r) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this group. Reload and try again.",
        );
      }
      const fields = [
        ...(current.name !== input.name ? ["name"] : []),
        ...(current.discountBp !== input.discountPercent ? ["discountBp"] : []),
      ];
      if (fields.length) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "customer_group.updated",
          entityType: "customer_group",
          entityId: id,
          data: {
            fields,
            ...(fields.includes("discountBp")
              ? { discountBp: { from: current.discountBp, to: input.discountPercent } }
              : {}),
          },
        });
      }
    });
  } catch (err) {
    if (nameTaken(err)) throw TAKEN();
    throw err;
  }
  return getCustomerGroup(ctx, id);
}

export async function deleteCustomerGroup(ctx: StaffContext, id: string) {
  const current = await getCustomerGroup(ctx, id);
  const inUse = () =>
    new DomainError(
      409,
      "GROUP_IN_USE",
      "Customers belong to this group. Move them to another group first.",
    );
  if (current.customerCount > 0) throw inUse();
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(customerGroup)
        .where(
          and(eq(customerGroup.id, id), eq(customerGroup.organizationId, ctx.organization.id)),
        );
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "customer_group.deleted",
        entityType: "customer_group",
        entityId: id,
        data: { name: current.name, discountBp: current.discountBp },
      });
    });
  } catch (err) {
    // A customer was assigned between the count and the delete: the FK refuses.
    const e = err as { code?: string; cause?: { code?: string } };
    if (e?.code === "23503" || e?.cause?.code === "23503") throw inUse();
    throw err;
  }
}
