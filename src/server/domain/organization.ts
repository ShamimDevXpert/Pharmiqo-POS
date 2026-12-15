import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type * as schema from "@/server/db/schema";
import { branch, contact, organization, role, rolePermission } from "@/server/db/schema";
import { SYSTEM_ROLES } from "@/server/auth/permissions";

type Db = PostgresJsDatabase<typeof schema>;

export type BranchInput = {
  code: string;
  name: string;
  nameBn?: string;
  address?: string;
  phone?: string;
};

/**
 * Create an organization with its system roles and branches in one transaction.
 * Idempotent by organization name: an existing organization is returned unchanged
 * apart from missing roles/permissions/branches being added (never removed or overwritten).
 */
export async function ensureOrganization(
  db: Db,
  input: { name: string; nameBn?: string; branches: BranchInput[] },
) {
  return db.transaction(async (tx) => {
    // Serialise concurrent bootstraps of the same organization name.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"org:" + input.name}))`);

    let org = (
      await tx.select().from(organization).where(eq(organization.name, input.name)).limit(1)
    )[0];
    if (!org) {
      [org] = await tx
        .insert(organization)
        .values({ name: input.name, nameBn: input.nameBn })
        .returning();
    }
    if (!org) throw new Error("Organization insert failed");

    for (const [name, def] of Object.entries(SYSTEM_ROLES)) {
      await tx
        .insert(role)
        .values({ organizationId: org.id, name, isSystem: def.isSystem })
        .onConflictDoNothing();
      const [r] = await tx
        .select()
        .from(role)
        .where(and(eq(role.organizationId, org.id), sql`lower(${role.name}) = lower(${name})`));
      if (!r) throw new Error(`Role ${name} missing after insert`);
      if (def.permissions.length > 0) {
        await tx
          .insert(rolePermission)
          .values(def.permissions.map((permission) => ({ roleId: r.id, permission })))
          .onConflictDoNothing();
      }
    }

    for (const b of input.branches) {
      await tx
        .insert(branch)
        .values({ organizationId: org.id, ...b })
        .onConflictDoNothing();
    }

    // D26: every organization has one protected Walk-in Customer for POS cash sales.
    const [walkIn] = await tx
      .select({ id: contact.id })
      .from(contact)
      .where(and(eq(contact.organizationId, org.id), eq(contact.isDefault, true)));
    if (!walkIn) {
      await tx.insert(contact).values({
        organizationId: org.id,
        type: "customer",
        kind: "individual",
        code: "WALK-IN",
        firstName: "Walk-in Customer",
        isDefault: true,
      });
    }

    return org;
  });
}
