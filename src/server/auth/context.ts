import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { getAuth } from "@/server/auth/auth";
import { ALL_PERMISSIONS, isPermission, type Permission } from "@/server/auth/permissions";
import { type Locale, toLocale } from "@/lib/i18n/locale";
import { getDb } from "@/server/db/client";
import {
  branch,
  membership,
  membershipBranch,
  organization,
  role,
  rolePermission,
  user,
} from "@/server/db/schema";

export const BRANCH_COOKIE = "pharmiqo.branch";

export type BranchSummary = { id: string; code: string; name: string; nameBn: string | null };

export type StaffContext = {
  user: { id: string; name: string; email: string; username: string | null };
  /** The language this person chose (D107). */
  locale: Locale;
  sessionId: string;
  organization: { id: string; name: string; nameBn: string | null };
  membershipId: string;
  /** S23 "All Locations": every current and future active branch. */
  allBranches: boolean;
  role: { id: string; name: string; isSystem: boolean };
  permissions: ReadonlySet<Permission>;
  /** Active branches this staff member may work in, ordered by name (first one is the default). */
  branches: BranchSummary[];
  /** Branch selected for this session (cookie), always one of `branches`; null if none granted. */
  currentBranch: BranchSummary | null;
  maxDiscountBp: number | null;
};

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Resolve the signed-in staff member from trusted server data on every request:
 * session → active membership → role permissions → granted active branches.
 * Returns null when signed out, the session is invalid, or the membership is disabled.
 */
export async function loadStaffContext(
  requestHeaders: Headers,
  selectedBranchId: string | undefined,
): Promise<StaffContext | null> {
  const s = await getAuth().api.getSession({ headers: requestHeaders });
  if (!s) return null;
  const db = getDb();

  const [m] = await db
    .select({
      membershipId: membership.id,
      allBranches: membership.allBranches,
      maxDiscountBp: membership.maxDiscountBp,
      roleId: role.id,
      roleName: role.name,
      roleIsSystem: role.isSystem,
      orgId: organization.id,
      orgName: organization.name,
      orgNameBn: organization.nameBn,
      locale: user.locale,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .innerJoin(role, eq(role.id, membership.roleId))
    .innerJoin(organization, eq(organization.id, membership.organizationId))
    .where(
      and(
        eq(membership.userId, s.user.id),
        eq(membership.status, "active"),
        eq(membership.loginEnabled, true),
      ),
    )
    .limit(1);
  if (!m) return null;

  const perms = await db
    .select({ permission: rolePermission.permission })
    .from(rolePermission)
    .where(eq(rolePermission.roleId, m.roleId));

  const branchCols = { id: branch.id, code: branch.code, name: branch.name, nameBn: branch.nameBn };
  let branches: BranchSummary[];
  if (m.allBranches) {
    branches = await db
      .select(branchCols)
      .from(branch)
      .where(and(eq(branch.organizationId, m.orgId), eq(branch.isActive, true)))
      .orderBy(asc(branch.name), asc(branch.code));
  } else {
    const granted = db
      .select({ id: membershipBranch.branchId })
      .from(membershipBranch)
      .where(eq(membershipBranch.membershipId, m.membershipId));
    branches = await db
      .select(branchCols)
      .from(branch)
      .where(
        and(
          eq(branch.organizationId, m.orgId),
          eq(branch.isActive, true),
          inArray(branch.id, granted),
        ),
      )
      .orderBy(asc(branch.name), asc(branch.code));
  }

  const currentBranch = branches.find((b) => b.id === selectedBranchId) ?? branches[0] ?? null;

  return {
    user: {
      id: s.user.id,
      name: s.user.name,
      email: s.user.email,
      username: (s.user as { username?: string | null }).username ?? null,
    },
    locale: toLocale(m.locale),
    sessionId: s.session.id,
    organization: { id: m.orgId, name: m.orgName, nameBn: m.orgNameBn },
    membershipId: m.membershipId,
    allBranches: m.allBranches,
    role: { id: m.roleId, name: m.roleName, isSystem: m.roleIsSystem },
    // The system (Owner) role always holds every permission, including ones added by later releases.
    permissions: m.roleIsSystem
      ? new Set(ALL_PERMISSIONS)
      : new Set(perms.map((p) => p.permission).filter(isPermission)),
    branches,
    currentBranch,
    maxDiscountBp: m.maxDiscountBp,
  };
}

/** Staff context for the current request (Server Components, Server Actions, Route Handlers). */
export async function getStaffContext(): Promise<StaffContext | null> {
  const [h, c] = await Promise.all([headers(), cookies()]);
  return loadStaffContext(h, c.get(BRANCH_COOKIE)?.value);
}

export function hasPermission(ctx: StaffContext, permission: Permission): boolean {
  return ctx.permissions.has(permission);
}

export function requirePermission(ctx: StaffContext, permission: Permission): void {
  if (!hasPermission(ctx, permission)) {
    throw new AuthError(403, "FORBIDDEN", "You do not have permission to do this.");
  }
}

/** Throws unless the branch is one this staff member may use. Same error for "not yours" and "doesn't exist". */
export function requireBranch(ctx: StaffContext, branchId: string): BranchSummary {
  const b = ctx.branches.find((x) => x.id === branchId);
  if (!b) throw new AuthError(403, "BRANCH_FORBIDDEN", "You cannot use this branch.");
  return b;
}
