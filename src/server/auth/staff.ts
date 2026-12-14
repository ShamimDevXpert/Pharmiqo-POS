import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getAuth } from "@/server/auth/auth";
import { getDb } from "@/server/db/client";
import { USERNAME_RE } from "@/lib/validation/users";
import { auditEvent, membership, membershipBranch, role, user } from "@/server/db/schema";

/** Same rule Better Auth's username plugin applies at sign-in. */
export const USERNAME_PATTERN = USERNAME_RE;

export type NewStaff = {
  organizationId: string;
  name: string;
  email: string;
  username: string;
  /** Required when login is allowed; ignored otherwise. */
  password?: string;
  /** Role by name (CLI/fixtures) or id (Users screen). One of the two is required. */
  roleName?: string;
  roleId?: string;
  loginEnabled?: boolean;
  isActive?: boolean;
  prefix?: string | null;
  firstName?: string;
  lastName?: string | null;
  mobile?: string | null;
  commissionBp?: number;
  maxDiscountBp?: number | null;
  allBranches?: boolean;
  branchIds?: string[];
  actorUserId?: string | null;
};

/**
 * Create a staff login (user + credential account) and its membership atomically
 * from the caller's perspective: if the membership fails, the user is removed again.
 * Used by the owner bootstrap script now and by the Users screen in M02.
 */
export async function createStaff(input: NewStaff) {
  const auth = getAuth();
  const ctx = await auth.$context;
  const db = getDb();

  const [r] = await db
    .select()
    .from(role)
    .where(
      and(
        eq(role.organizationId, input.organizationId),
        input.roleId
          ? eq(role.id, input.roleId)
          : sql`lower(${role.name}) = lower(${input.roleName ?? ""})`,
      ),
    );
  if (!r) throw new Error(`Role "${input.roleName ?? input.roleId}" not found`);
  const loginEnabled = input.loginEnabled ?? true;
  if (loginEnabled && (input.password ?? "").length < 8) {
    throw new Error("Password must be at least 8 characters");
  }
  if (!USERNAME_PATTERN.test(input.username)) {
    throw new Error("Username must be 3–32 letters, digits, dots or underscores");
  }

  const created = await ctx.internalAdapter.createUser(
    {
      name: input.name,
      email: input.email.toLowerCase(),
      username: input.username.toLowerCase(),
      displayUsername: input.username,
    },
    { method: "admin" },
  );
  let membershipId = "";
  try {
    if (loginEnabled && input.password) {
      await ctx.internalAdapter.linkAccount({
        userId: created.id,
        providerId: "credential",
        accountId: created.id,
        password: await ctx.password.hash(input.password),
      });
    }
    const [first = "", ...rest] = input.name.trim().split(/\s+/);
    await db.transaction(async (tx) => {
      const [m] = await tx
        .insert(membership)
        .values({
          organizationId: input.organizationId,
          userId: created.id,
          roleId: r.id,
          allBranches: input.allBranches ?? false,
          status: input.isActive === false ? "disabled" : "active",
          loginEnabled,
          prefix: input.prefix ?? null,
          firstName: input.firstName ?? first,
          lastName: input.lastName !== undefined ? input.lastName : rest.join(" ") || null,
          mobile: input.mobile ?? null,
          commissionBp: input.commissionBp ?? 0,
          maxDiscountBp: input.maxDiscountBp ?? null,
        })
        .returning();
      if (!m) throw new Error("Membership insert failed");
      membershipId = m.id;
      if (input.branchIds?.length) {
        await tx.insert(membershipBranch).values(
          input.branchIds.map((branchId) => ({
            organizationId: input.organizationId,
            membershipId: m.id,
            branchId,
          })),
        );
      }
      await tx.insert(auditEvent).values({
        organizationId: input.organizationId,
        actorUserId: input.actorUserId ?? null,
        action: "staff.created",
        entityType: "user",
        entityId: created.id,
        data: {
          role: r.name,
          allBranches: input.allBranches ?? false,
          branchCount: input.branchIds?.length ?? 0,
          loginEnabled,
          active: input.isActive !== false,
        },
      });
    });
  } catch (err) {
    await db.delete(user).where(eq(user.id, created.id)); // cascades account/session
    throw err;
  }
  return { ...created, membershipId };
}

export type CreatedStaff = Awaited<ReturnType<typeof createStaff>>;
