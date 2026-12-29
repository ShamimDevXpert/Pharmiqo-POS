import "server-only";
import { and, asc, count, desc, eq, ilike, inArray, ne, sql } from "drizzle-orm";
import type { RoleInput, RoleListQuery, UpdateRoleInput } from "@/lib/validation/roles";
import type { StaffContext } from "@/server/auth/context";
import { currentLocale } from "@/lib/i18n/locale";
import { PERMISSION_GROUPS_BN, PERMISSIONS_BN } from "@/lib/i18n/permissions-bn";
import {
  ALL_PERMISSIONS,
  isPermission,
  isReady,
  PERMISSIONS,
  type Permission,
} from "@/server/auth/permissions";
import { getDb } from "@/server/db/client";
import { auditEvent, membership, role, rolePermission } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type RoleListItem = {
  id: string;
  name: string;
  isSystem: boolean;
  userCount: number;
  /** True when the caller may edit/delete it (not system, not their own role, no extra permissions). */
  manageable: boolean;
};

export type RoleDetail = RoleListItem & { permissions: Permission[]; updatedAt: string };

/** Permission catalog grouped for the editor, in catalog order. */
export function permissionGroups(): {
  group: string;
  items: { key: Permission; label: string }[];
}[] {
  const bangla = currentLocale() === "bn";
  const groups = new Map<string, { key: Permission; label: string }[]>();
  for (const key of ALL_PERMISSIONS.filter(isReady)) {
    const def = PERMISSIONS[key];
    const list = groups.get(def.group) ?? [];
    list.push({ key, label: bangla ? PERMISSIONS_BN[key] : def.label });
    groups.set(def.group, list);
  }
  return [...groups].map(([group, items]) => ({
    group: bangla ? (PERMISSION_GROUPS_BN[group] ?? group) : group,
    items,
  }));
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

async function permissionsOf(roleIds: string[]) {
  const map = new Map<string, Permission[]>();
  if (!roleIds.length) return map;
  const rows = await getDb()
    .select({ roleId: rolePermission.roleId, permission: rolePermission.permission })
    .from(rolePermission)
    .where(inArray(rolePermission.roleId, roleIds));
  for (const r of rows) {
    if (!isPermission(r.permission)) continue;
    const list = map.get(r.roleId) ?? [];
    list.push(r.permission);
    map.set(r.roleId, list);
  }
  return map;
}

function manageable(ctx: StaffContext, r: { id: string; isSystem: boolean }, perms: Permission[]) {
  return !r.isSystem && r.id !== ctx.role.id && perms.every((p) => ctx.permissions.has(p));
}

export async function listRoles(ctx: StaffContext, q: RoleListQuery) {
  const db = getDb();
  const where = and(
    eq(role.organizationId, ctx.organization.id),
    q.q ? ilike(role.name, `%${escapeLike(q.q)}%`) : undefined,
  );
  const users = db
    .select({ roleId: membership.roleId, n: count().as("n") })
    .from(membership)
    .groupBy(membership.roleId)
    .as("users");
  const rows = await db
    .select({
      id: role.id,
      name: role.name,
      isSystem: role.isSystem,
      userCount: sql<number>`coalesce(${users.n}, 0)::int`,
    })
    .from(role)
    .leftJoin(users, eq(users.roleId, role.id))
    .where(where)
    .orderBy(desc(role.isSystem), (q.dir === "desc" ? desc : asc)(sql`lower(${role.name})`))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  const [total] = await db.select({ n: count() }).from(role).where(where);
  const perms = await permissionsOf(rows.map((r) => r.id));
  return {
    items: rows.map((r): RoleListItem => ({
      ...r,
      manageable: manageable(ctx, r, perms.get(r.id) ?? []),
    })),
    total: total?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getRole(ctx: StaffContext, id: string): Promise<RoleDetail> {
  const db = getDb();
  const [r] = await db
    .select()
    .from(role)
    .where(and(eq(role.id, id), eq(role.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(404, "NOT_FOUND", "Role not found.");
  const [uc] = await db.select({ n: count() }).from(membership).where(eq(membership.roleId, id));
  const perms = (await permissionsOf([id])).get(id) ?? [];
  // Keep catalog order for stable display and comparisons.
  const ordered = ALL_PERMISSIONS.filter((p) => perms.includes(p));
  return {
    id: r.id,
    name: r.name,
    isSystem: r.isSystem,
    userCount: uc?.n ?? 0,
    manageable: manageable(ctx, r, ordered),
    permissions: ordered,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function checkPermissions(ctx: StaffContext, requested: string[]): Permission[] {
  const unknown = requested.filter((p) => !isPermission(p));
  if (unknown.length) {
    throw new DomainError(422, "VALIDATION", "Unknown permission.", [
      { path: "permissions", message: `Unknown permission: ${unknown.join(", ")}` },
    ]);
  }
  const perms = ALL_PERMISSIONS.filter((p) => requested.includes(p));
  if (perms.some((p) => !ctx.permissions.has(p))) {
    throw new DomainError(
      403,
      "ROLE_ESCALATION",
      "You cannot give a role permissions you do not have.",
    );
  }
  return perms;
}

async function assertNameFree(ctx: StaffContext, name: string, exceptId?: string) {
  const [hit] = await getDb()
    .select({ id: role.id })
    .from(role)
    .where(
      and(
        eq(role.organizationId, ctx.organization.id),
        sql`lower(${role.name}) = lower(${name})`,
        exceptId ? ne(role.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (hit) {
    throw new DomainError(409, "ROLE_NAME_TAKEN", "A role with this name already exists.", {
      path: "name",
    });
  }
}

function pgCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const c = (e as { code?: unknown }).code;
    if (typeof c === "string" && /^\d{5}$/.test(c)) return c;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

function guardEditable(ctx: StaffContext, r: RoleDetail) {
  if (r.isSystem) throw new DomainError(403, "SYSTEM_ROLE", "The Owner role cannot be changed.");
  if (r.id === ctx.role.id)
    throw new DomainError(403, "OWN_ROLE", "You cannot change the role you hold.");
  if (r.permissions.some((p) => !ctx.permissions.has(p))) {
    throw new DomainError(
      403,
      "ROLE_ESCALATION",
      "This role has permissions you do not have, so you cannot change it.",
    );
  }
}

export async function createRole(ctx: StaffContext, input: RoleInput) {
  const perms = checkPermissions(ctx, input.permissions);
  await assertNameFree(ctx, input.name);
  try {
    return await getDb().transaction(async (tx) => {
      const [r] = await tx
        .insert(role)
        .values({ organizationId: ctx.organization.id, name: input.name })
        .returning();
      if (!r) throw new Error("Role insert failed");
      if (perms.length) {
        await tx
          .insert(rolePermission)
          .values(perms.map((permission) => ({ roleId: r.id, permission })));
      }
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "role.created",
        entityType: "role",
        entityId: r.id,
        data: { name: r.name, permissions: perms },
      });
      return { id: r.id };
    });
  } catch (err) {
    if (pgCode(err) === "23505") {
      throw new DomainError(409, "ROLE_NAME_TAKEN", "A role with this name already exists.", {
        path: "name",
      });
    }
    throw err;
  }
}

export async function updateRole(ctx: StaffContext, id: string, input: UpdateRoleInput) {
  const current = await getRole(ctx, id);
  guardEditable(ctx, current);
  const perms = checkPermissions(ctx, input.permissions);
  await assertNameFree(ctx, input.name, id);
  const added = perms.filter((p) => !current.permissions.includes(p));
  const removed = current.permissions.filter((p) => !perms.includes(p));
  try {
    await getDb().transaction(async (tx) => {
      const updated = await tx
        .update(role)
        .set({ name: input.name })
        .where(
          and(
            eq(role.id, id),
            eq(role.organizationId, ctx.organization.id),
            eq(role.isSystem, false),
            sql`date_trunc('milliseconds', ${role.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: role.id });
      if (!updated.length) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this role. Reload and try again.",
        );
      }
      if (removed.length) {
        await tx
          .delete(rolePermission)
          .where(and(eq(rolePermission.roleId, id), inArray(rolePermission.permission, removed)));
      }
      if (added.length) {
        await tx
          .insert(rolePermission)
          .values(added.map((permission) => ({ roleId: id, permission })));
      }
      if (added.length || removed.length || input.name !== current.name) {
        await tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action: "role.updated",
          entityType: "role",
          entityId: id,
          data: {
            name: input.name,
            ...(input.name !== current.name ? { renamedFrom: current.name } : {}),
            added,
            removed,
          },
        });
      }
    });
  } catch (err) {
    if (pgCode(err) === "23505") {
      throw new DomainError(409, "ROLE_NAME_TAKEN", "A role with this name already exists.", {
        path: "name",
      });
    }
    throw err;
  }
  return getRole(ctx, id);
}

export async function deleteRole(ctx: StaffContext, id: string) {
  const current = await getRole(ctx, id);
  guardEditable(ctx, current);
  const inUse = () =>
    new DomainError(409, "ROLE_IN_USE", "Staff still use this role. Give them another role first.");
  if (current.userCount > 0) throw inUse();
  try {
    await getDb().transaction(async (tx) => {
      await tx
        .delete(role)
        .where(
          and(
            eq(role.id, id),
            eq(role.organizationId, ctx.organization.id),
            eq(role.isSystem, false),
          ),
        );
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "role.deleted",
        entityType: "role",
        entityId: id,
        data: { name: current.name, permissions: current.permissions },
      });
    });
  } catch (err) {
    // A staff member was given this role between the check and the delete: the FK refuses it.
    if (pgCode(err) === "23503") throw inUse();
    throw err;
  }
}
