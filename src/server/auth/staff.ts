import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { getAuth } from "@/server/auth/auth";
import { getDb } from "@/server/db/client";
import { auditEvent, membership, membershipBranch, role, user } from "@/server/db/schema";

/** Same rule Better Auth's username plugin applies at sign-in (letters, digits, _ and .). */
export const USERNAME_PATTERN = /^[A-Za-z0-9_.]{3,32}$/;

export type NewStaff = {
  organizationId: string;
  name: string;
  email: string;
  username: string;
  password: string;
  roleName: string;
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
        sql`lower(${role.name}) = lower(${input.roleName})`,
      ),
    );
  if (!r) throw new Error(`Role "${input.roleName}" not found`);
  if (input.password.length < 8) throw new Error("Password must be at least 8 characters");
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
  try {
    await ctx.internalAdapter.linkAccount({
      userId: created.id,
      providerId: "credential",
      accountId: created.id,
      password: await ctx.password.hash(input.password),
    });
    await db.transaction(async (tx) => {
      const [m] = await tx
        .insert(membership)
        .values({
          organizationId: input.organizationId,
          userId: created.id,
          roleId: r.id,
          allBranches: input.allBranches ?? false,
        })
        .returning();
      if (!m) throw new Error("Membership insert failed");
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
        data: { role: r.name, allBranches: input.allBranches ?? false },
      });
    });
  } catch (err) {
    await db.delete(user).where(eq(user.id, created.id)); // cascades account/session
    throw err;
  }
  return created;
}
