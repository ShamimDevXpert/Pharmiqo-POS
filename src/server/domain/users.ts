import "server-only";
import { randomInt } from "node:crypto";
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import type { CreateUserInput, UpdateUserInput, UserListQuery } from "@/lib/validation/users";
import { getAuth } from "@/server/auth/auth";
import type { StaffContext } from "@/server/auth/context";
import { isPermission } from "@/server/auth/permissions";
import { createStaff } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import {
  account,
  auditEvent,
  branch,
  membership,
  membershipBranch,
  role,
  rolePermission,
  session,
  user,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type StaffListItem = {
  id: string;
  userId: string;
  username: string | null;
  name: string;
  email: string;
  mobile: string | null;
  role: { id: string; name: string; isSystem: boolean };
  status: "active" | "disabled";
  loginEnabled: boolean;
  allBranches: boolean;
  branches: { id: string; code: string; name: string }[];
  /** Optimistic-concurrency token for edits. */
  updatedAt: string;
};

export type StaffDetail = StaffListItem & {
  prefix: string | null;
  firstName: string;
  lastName: string | null;
  commissionBp: number;
  maxDiscountBp: number | null;
  hasPassword: boolean;
  createdAt: string;
};

export function displayName(p: {
  prefix: string | null;
  firstName: string;
  lastName: string | null;
}): string {
  return [p.prefix, p.firstName, p.lastName].filter(Boolean).join(" ");
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const NOT_FOUND = () => new DomainError(404, "NOT_FOUND", "User not found.");

/* ------------------------------------------------------------------ */
/* Read                                                                 */
/* ------------------------------------------------------------------ */

const listCols = {
  id: membership.id,
  userId: user.id,
  username: user.displayUsername,
  email: user.email,
  prefix: membership.prefix,
  firstName: membership.firstName,
  lastName: membership.lastName,
  mobile: membership.mobile,
  status: membership.status,
  loginEnabled: membership.loginEnabled,
  allBranches: membership.allBranches,
  roleId: role.id,
  roleName: role.name,
  roleIsSystem: role.isSystem,
  updatedAt: membership.updatedAt,
};

async function branchesFor(membershipIds: string[]) {
  if (membershipIds.length === 0)
    return new Map<string, { id: string; code: string; name: string }[]>();
  const rows = await getDb()
    .select({
      membershipId: membershipBranch.membershipId,
      id: branch.id,
      code: branch.code,
      name: branch.name,
    })
    .from(membershipBranch)
    .innerJoin(branch, eq(branch.id, membershipBranch.branchId))
    .where(inArray(membershipBranch.membershipId, membershipIds))
    .orderBy(asc(branch.name), asc(branch.code));
  const map = new Map<string, { id: string; code: string; name: string }[]>();
  for (const r of rows) {
    const list = map.get(r.membershipId) ?? [];
    list.push({ id: r.id, code: r.code, name: r.name });
    map.set(r.membershipId, list);
  }
  return map;
}

function toItem(
  r: {
    id: string;
    userId: string;
    username: string | null;
    email: string;
    prefix: string | null;
    firstName: string;
    lastName: string | null;
    mobile: string | null;
    status: "active" | "disabled";
    loginEnabled: boolean;
    allBranches: boolean;
    roleId: string;
    roleName: string;
    roleIsSystem: boolean;
    updatedAt: Date;
  },
  branches: Map<string, { id: string; code: string; name: string }[]>,
): StaffListItem {
  return {
    id: r.id,
    userId: r.userId,
    username: r.username,
    name: displayName(r),
    email: r.email,
    mobile: r.mobile,
    role: { id: r.roleId, name: r.roleName, isSystem: r.roleIsSystem },
    status: r.status,
    loginEnabled: r.loginEnabled,
    allBranches: r.allBranches,
    branches: branches.get(r.id) ?? [],
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function listStaff(ctx: StaffContext, q: UserListQuery, opts: { all?: boolean } = {}) {
  const db = getDb();
  const where: SQL[] = [eq(membership.organizationId, ctx.organization.id)];
  if (q.status !== "all") where.push(eq(membership.status, q.status));
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(user.username, like),
        ilike(user.email, like),
        ilike(membership.firstName, like),
        ilike(membership.lastName, like),
        ilike(membership.mobile, like),
        ilike(role.name, like),
      )!,
    );
  }
  const dirFn = q.dir === "desc" ? desc : asc;
  const sortCol = {
    username: user.username,
    name: sql`lower(${membership.firstName} || ' ' || coalesce(${membership.lastName}, ''))`,
    role: sql`lower(${role.name})`,
    email: user.email,
    status: membership.status,
  }[q.sort];

  const base = db
    .select(listCols)
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(role, eq(role.id, membership.roleId))
    .where(and(...where))
    .orderBy(dirFn(sortCol), asc(user.username), asc(membership.id));

  const rows = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);

  const [totalRow] = await db
    .select({ n: count() })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(role, eq(role.id, membership.roleId))
    .where(and(...where));

  const branches = await branchesFor(rows.map((r) => r.id));
  return {
    items: rows.map((r) => toItem(r, branches)),
    total: totalRow?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

export async function getStaff(ctx: StaffContext, id: string): Promise<StaffDetail> {
  const db = getDb();
  const [r] = await db
    .select({
      ...listCols,
      commissionBp: membership.commissionBp,
      maxDiscountBp: membership.maxDiscountBp,
      createdAt: membership.createdAt,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(role, eq(role.id, membership.roleId))
    .where(and(eq(membership.id, id), eq(membership.organizationId, ctx.organization.id)));
  if (!r) throw NOT_FOUND();
  const [cred] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, r.userId), eq(account.providerId, "credential")))
    .limit(1);
  const branches = await branchesFor([r.id]);
  return {
    ...toItem(r, branches),
    prefix: r.prefix,
    firstName: r.firstName,
    lastName: r.lastName,
    commissionBp: r.commissionBp,
    maxDiscountBp: r.maxDiscountBp,
    hasPassword: Boolean(cred),
    createdAt: r.createdAt.toISOString(),
  };
}

/** Roles and active branches the actor may hand out on the form. */
export async function assignableOptions(ctx: StaffContext) {
  const db = getDb();
  const roles = await db
    .select({ id: role.id, name: role.name, isSystem: role.isSystem })
    .from(role)
    .where(eq(role.organizationId, ctx.organization.id))
    .orderBy(asc(role.name));
  const perms = await db
    .select({ roleId: rolePermission.roleId, permission: rolePermission.permission })
    .from(rolePermission)
    .innerJoin(role, eq(role.id, rolePermission.roleId))
    .where(eq(role.organizationId, ctx.organization.id));
  const allowed = roles.filter((r) => canAssignRole(ctx, r, perms));
  const branches = ctx.allBranches
    ? await db
        .select({ id: branch.id, code: branch.code, name: branch.name })
        .from(branch)
        .where(and(eq(branch.organizationId, ctx.organization.id), eq(branch.isActive, true)))
        .orderBy(asc(branch.name), asc(branch.code))
    : ctx.branches.map((b) => ({ id: b.id, code: b.code, name: b.name }));
  return { roles: allowed, branches, canGrantAllBranches: ctx.allBranches };
}

/* ------------------------------------------------------------------ */
/* Guards                                                               */
/* ------------------------------------------------------------------ */

function canAssignRole(
  ctx: StaffContext,
  r: { id: string; isSystem: boolean },
  perms: { roleId: string; permission: string }[],
): boolean {
  if (r.isSystem) return ctx.role.isSystem; // only an Owner can make an Owner
  return perms
    .filter((p) => p.roleId === r.id)
    .every((p) => !isPermission(p.permission) || ctx.permissions.has(p.permission));
}

async function loadAssignableRole(ctx: StaffContext, roleId: string) {
  const db = getDb();
  const [r] = await db
    .select({ id: role.id, name: role.name, isSystem: role.isSystem })
    .from(role)
    .where(and(eq(role.id, roleId), eq(role.organizationId, ctx.organization.id)));
  if (!r) throw new DomainError(422, "INVALID_ROLE", "Choose a valid role.");
  const perms = await db
    .select({ roleId: rolePermission.roleId, permission: rolePermission.permission })
    .from(rolePermission)
    .where(eq(rolePermission.roleId, r.id));
  if (!canAssignRole(ctx, r, perms)) {
    throw new DomainError(
      403,
      "ROLE_ESCALATION",
      "You cannot give a role with more access than your own.",
    );
  }
  return r;
}

async function checkBranches(ctx: StaffContext, allBranches: boolean, branchIds: string[]) {
  if (allBranches) {
    if (!ctx.allBranches) {
      throw new DomainError(
        403,
        "BRANCH_ESCALATION",
        "Only staff with All Locations can grant All Locations.",
      );
    }
    return [];
  }
  const ids = [...new Set(branchIds)];
  const rows = await getDb()
    .select({ id: branch.id })
    .from(branch)
    .where(
      and(
        eq(branch.organizationId, ctx.organization.id),
        eq(branch.isActive, true),
        inArray(branch.id, ids),
      ),
    );
  if (rows.length !== ids.length) {
    throw new DomainError(422, "INVALID_BRANCH", "Choose valid, open locations.", {
      path: "branchIds",
    });
  }
  if (!ctx.allBranches) {
    const mine = new Set(ctx.branches.map((b) => b.id));
    if (ids.some((id) => !mine.has(id))) {
      throw new DomainError(
        403,
        "BRANCH_ESCALATION",
        "You can only grant locations you have yourself.",
      );
    }
  }
  return ids;
}

async function assertUnique(email: string, username: string | null, exceptUserId?: string) {
  const db = getDb();
  const [e] = await db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        sql`lower(${user.email}) = ${email.toLowerCase()}`,
        exceptUserId ? ne(user.id, exceptUserId) : undefined,
      ),
    )
    .limit(1);
  if (e)
    throw new DomainError(409, "EMAIL_TAKEN", "This e-mail is already used.", { path: "email" });
  if (username) {
    const [u] = await db
      .select({ id: user.id })
      .from(user)
      .where(
        and(
          eq(user.username, username.toLowerCase()),
          exceptUserId ? ne(user.id, exceptUserId) : undefined,
        ),
      )
      .limit(1);
    if (u) {
      throw new DomainError(409, "USERNAME_TAKEN", "This username is already taken.", {
        path: "username",
      });
    }
  }
}

/** "Rahim Uddin" → "rahim" + 4 digits, retried until free. */
async function generateUsername(firstName: string): Promise<string> {
  const stem =
    firstName
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9]/g, "")
      .toLowerCase()
      .slice(0, 20) || "staff";
  const db = getDb();
  for (let i = 0; i < 20; i++) {
    const candidate = `${stem.length >= 3 ? stem : `${stem}staff`}${randomInt(1000, 10000)}`;
    const [hit] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.username, candidate))
      .limit(1);
    if (!hit) return candidate;
  }
  throw new DomainError(409, "USERNAME_TAKEN", "Could not generate a free username; enter one.", {
    path: "username",
  });
}

function isUniqueViolation(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    if ((e as { code?: string }).code === "23505") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Write                                                                */
/* ------------------------------------------------------------------ */

export async function createUser(ctx: StaffContext, input: CreateUserInput) {
  const r = await loadAssignableRole(ctx, input.roleId);
  const branchIds = await checkBranches(ctx, input.allBranches, input.branchIds);
  const username = input.username ?? (await generateUsername(input.firstName));
  await assertUnique(input.email, username);
  try {
    const created = await createStaff({
      organizationId: ctx.organization.id,
      name: [input.firstName, input.lastName].filter(Boolean).join(" "),
      email: input.email,
      username,
      password: input.loginEnabled ? input.password : undefined,
      roleId: r.id,
      loginEnabled: input.loginEnabled,
      isActive: input.isActive,
      prefix: input.prefix,
      firstName: input.firstName,
      lastName: input.lastName,
      mobile: input.mobile,
      commissionBp: input.commissionPercent,
      maxDiscountBp: input.maxDiscountPercent,
      allBranches: input.allBranches,
      branchIds,
      actorUserId: ctx.user.id,
    });
    return { id: created.membershipId, username };
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new DomainError(409, "DUPLICATE", "This e-mail or username is already used.");
    }
    throw err;
  }
}

export async function updateUser(ctx: StaffContext, id: string, input: UpdateUserInput) {
  const db = getDb();
  const current = await getStaff(ctx, id);
  const isSelf = current.userId === ctx.user.id;

  if (current.role.isSystem && !ctx.role.isSystem) {
    throw new DomainError(403, "OWNER_PROTECTED", "Only an owner can change an owner.");
  }
  if (current.allBranches && !ctx.allBranches) {
    throw new DomainError(
      403,
      "BRANCH_ESCALATION",
      "Only staff with All Locations can change this user.",
    );
  }
  if (
    isSelf &&
    (input.roleId !== current.role.id ||
      input.isActive !== (current.status === "active") ||
      input.loginEnabled !== current.loginEnabled ||
      input.allBranches !== current.allBranches ||
      (!input.allBranches &&
        [...new Set(input.branchIds)].sort().join() !==
          current.branches
            .map((b) => b.id)
            .sort()
            .join()))
  ) {
    throw new DomainError(
      403,
      "SELF_CHANGE",
      "You cannot change your own role, status, login or locations.",
    );
  }

  const r =
    input.roleId === current.role.id ? current.role : await loadAssignableRole(ctx, input.roleId);
  const branchIds = await checkBranches(ctx, input.allBranches, input.branchIds);

  const losesOwnership =
    current.role.isSystem &&
    current.status === "active" &&
    current.loginEnabled &&
    (!r.isSystem || !input.isActive || !input.loginEnabled);

  const username = input.username ?? current.username;
  if (!username) throw new DomainError(422, "VALIDATION", "Username is required.");
  await assertUnique(input.email, username, current.userId);

  const password = input.password ?? "";
  if (input.loginEnabled && !current.hasPassword && password === "") {
    throw new DomainError(422, "PASSWORD_REQUIRED", "Set a password to allow login.", {
      path: "password",
    });
  }

  const authCtx = await getAuth().$context;
  const hash = password ? await authCtx.password.hash(password) : null;

  const changed: string[] = [];
  const cmp = <T>(field: string, a: T, b: T) => {
    if (a !== b) changed.push(field);
  };
  cmp("prefix", current.prefix, input.prefix);
  cmp("firstName", current.firstName, input.firstName);
  cmp("lastName", current.lastName, input.lastName);
  cmp("email", current.email, input.email);
  cmp("mobile", current.mobile, input.mobile);
  cmp("username", current.username?.toLowerCase(), username.toLowerCase());
  cmp("role", current.role.id, r.id);
  cmp("loginEnabled", current.loginEnabled, input.loginEnabled);
  cmp("commission", current.commissionBp, input.commissionPercent);
  cmp("maxDiscount", current.maxDiscountBp, input.maxDiscountPercent);
  cmp("allBranches", current.allBranches, input.allBranches);
  const beforeBranches = current.branches
    .map((b) => b.id)
    .sort()
    .join();
  const afterBranches = [...branchIds].sort().join();
  if (!input.allBranches) cmp("branches", beforeBranches, afterBranches);
  const statusChange =
    input.isActive !== (current.status === "active")
      ? input.isActive
        ? "enabled"
        : "disabled"
      : null;

  try {
    await db.transaction(async (tx) => {
      if (losesOwnership) {
        // Lock the organization's owner memberships so two owners cannot remove each other at once.
        const owners = await tx
          .select({ id: membership.id })
          .from(membership)
          .innerJoin(role, eq(role.id, membership.roleId))
          .where(
            and(
              eq(membership.organizationId, ctx.organization.id),
              eq(role.isSystem, true),
              eq(membership.status, "active"),
              eq(membership.loginEnabled, true),
            ),
          )
          .orderBy(asc(membership.id)) // same lock order in every transaction → no deadlock
          .for("update", { of: membership });
        if (owners.every((o) => o.id === id)) {
          throw new DomainError(
            409,
            "LAST_OWNER",
            "This is the last active owner. Add another owner first.",
          );
        }
      }
      const updated = await tx
        .update(membership)
        .set({
          roleId: r.id,
          status: input.isActive ? "active" : "disabled",
          loginEnabled: input.loginEnabled,
          allBranches: input.allBranches,
          prefix: input.prefix,
          firstName: input.firstName,
          lastName: input.lastName,
          mobile: input.mobile,
          commissionBp: input.commissionPercent,
          maxDiscountBp: input.maxDiscountPercent,
        })
        .where(
          and(
            eq(membership.id, id),
            eq(membership.organizationId, ctx.organization.id),
            // ms precision: the API exposes ISO strings, the column stores microseconds.
            sql`date_trunc('milliseconds', ${membership.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
          ),
        )
        .returning({ id: membership.id });
      if (updated.length === 0) {
        throw new DomainError(
          409,
          "STALE",
          "Someone else changed this user. Reload and try again.",
        );
      }
      await tx
        .update(user)
        .set({
          name: [input.firstName, input.lastName].filter(Boolean).join(" "),
          email: input.email,
          username: username.toLowerCase(),
          displayUsername: username,
        })
        .where(eq(user.id, current.userId));

      await tx.delete(membershipBranch).where(eq(membershipBranch.membershipId, id));
      if (!input.allBranches && branchIds.length) {
        await tx.insert(membershipBranch).values(
          branchIds.map((branchId) => ({
            organizationId: ctx.organization.id,
            membershipId: id,
            branchId,
          })),
        );
      }

      if (hash) {
        const res = await tx
          .update(account)
          .set({ password: hash })
          .where(and(eq(account.userId, current.userId), eq(account.providerId, "credential")))
          .returning({ id: account.id });
        if (res.length === 0) {
          await tx.insert(account).values({
            id: crypto.randomUUID(),
            userId: current.userId,
            accountId: current.userId,
            providerId: "credential",
            password: hash,
          });
        }
      }

      // Anything that removes or changes the way in ends every open session immediately.
      if (hash || statusChange === "disabled" || (!input.loginEnabled && current.loginEnabled)) {
        await tx.delete(session).where(eq(session.userId, current.userId));
      }

      const audit = (action: string, data: Record<string, unknown>) =>
        tx.insert(auditEvent).values({
          organizationId: ctx.organization.id,
          actorUserId: ctx.user.id,
          action,
          entityType: "user",
          entityId: current.userId,
          data,
        });
      if (changed.length) await audit("staff.updated", { fields: changed, role: r.name });
      if (statusChange) await audit(`staff.${statusChange}`, {});
      if (hash) await audit("staff.password_reset", {});
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new DomainError(409, "DUPLICATE", "This e-mail or username is already used.");
    }
    throw err;
  }
  return getStaff(ctx, id);
}

/** Quick Disable / Enable from the list (same guards as the edit form). */
export async function setUserStatus(
  ctx: StaffContext,
  id: string,
  active: boolean,
  expectedUpdatedAt: string,
) {
  const current = await getStaff(ctx, id);
  return updateUser(ctx, id, {
    prefix: current.prefix,
    firstName: current.firstName,
    lastName: current.lastName,
    email: current.email,
    mobile: current.mobile,
    isActive: active,
    loginEnabled: current.loginEnabled,
    username: current.username,
    password: undefined,
    confirmPassword: undefined,
    roleId: current.role.id,
    allBranches: current.allBranches,
    branchIds: current.branches.map((b) => b.id),
    commissionPercent: current.commissionBp,
    maxDiscountPercent: current.maxDiscountBp,
    expectedUpdatedAt,
  });
}
