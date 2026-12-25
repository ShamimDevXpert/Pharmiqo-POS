import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql as dsql } from "drizzle-orm";
import {
  auditEvent,
  branch,
  membership,
  membershipBranch,
  organization,
  role,
  rolePermission,
  user,
} from "@/server/db/schema";
import { ALL_PERMISSIONS } from "@/server/auth/permissions";
import { ensureOrganization } from "@/server/domain/organization";
import { runMigrations } from "../../scripts/migrate";
import { DEMO_ORG, seed } from "../../scripts/seed";
import { openTestDb, resetTestDatabase } from "../support/db";
import { testDatabaseUrl } from "../support/test-db";

const { sql, db } = openTestDb();

/** Postgres error code of a rejected statement (drizzle wraps the driver error in `cause`). */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code ?? "unknown";
  }
  return "no-error";
}

let orgA: { id: string };
let orgB: { id: string };
let userId: string;

beforeAll(async () => {
  await resetTestDatabase();
  orgA = await ensureOrganization(db, { name: "Org A", branches: [{ code: "A1", name: "A one" }] });
  orgB = await ensureOrganization(db, { name: "Org B", branches: [{ code: "B1", name: "B one" }] });
  userId = "user-test-1";
  await db.insert(user).values({ id: userId, name: "Test User", email: "test.user@example.test" });
});

afterAll(async () => {
  await sql.end();
});

describe("migrations", () => {
  it("re-running is a no-op", async () => {
    await runMigrations(testDatabaseUrl());
    const rows = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as {
      entries: unknown[];
    };
    expect(journal.entries.length).toBeGreaterThanOrEqual(3);
    expect(rows[0]?.n).toBe(journal.entries.length);
  });
});

describe("organization bootstrap", () => {
  it("creates Owner with every permission, plus Manager and Cashier", async () => {
    const roles = await db.select().from(role).where(eq(role.organizationId, orgA.id));
    expect(roles.map((r) => r.name).sort()).toEqual(["Cashier", "Manager", "Owner"]);
    const owner = roles.find((r) => r.name === "Owner")!;
    expect(owner.isSystem).toBe(true);
    const perms = await db.select().from(rolePermission).where(eq(rolePermission.roleId, owner.id));
    expect(perms.map((p) => p.permission).sort()).toEqual([...ALL_PERMISSIONS].sort());
  });

  it("is idempotent, including under concurrent calls", async () => {
    const input = { name: "Org C", branches: [{ code: "C1", name: "C one" }] };
    const [x, y] = await Promise.all([
      ensureOrganization(db, input),
      ensureOrganization(db, input),
    ]);
    expect(x.id).toBe(y.id);
    const orgs = await db.select().from(organization).where(eq(organization.name, "Org C"));
    expect(orgs).toHaveLength(1);
    const roles = await db.select().from(role).where(eq(role.organizationId, x.id));
    expect(roles).toHaveLength(3);
  });

  it("seed script is safe to run twice", async () => {
    await seed(testDatabaseUrl());
    await seed(testDatabaseUrl());
    const [org] = await db.select().from(organization).where(eq(organization.name, DEMO_ORG.name));
    const branches = await db.select().from(branch).where(eq(branch.organizationId, org!.id));
    expect(branches.map((b) => b.code).sort()).toEqual(["B2", "MAIN"]);
  });
});

describe("constraints", () => {
  it("branch code is unique per organization, case-insensitive", async () => {
    expect(
      await pgError(db.insert(branch).values({ organizationId: orgA.id, code: "a1", name: "dup" })),
    ).toBe("23505");
    // same code in another organization is fine
    await db.insert(branch).values({ organizationId: orgB.id, code: "A1", name: "other org" });
  });

  it("branch code format is enforced", async () => {
    expect(
      await pgError(
        db.insert(branch).values({ organizationId: orgA.id, code: "bad code!", name: "x" }),
      ),
    ).toBe("23514");
  });

  it("a membership cannot use another organization's role", async () => {
    const [roleB] = await db.select().from(role).where(eq(role.organizationId, orgB.id)).limit(1);
    expect(
      await pgError(
        db.insert(membership).values({ organizationId: orgA.id, userId, roleId: roleB!.id }),
      ),
    ).toBe("23503");
  });

  it("a membership cannot be granted another organization's branch", async () => {
    const [roleA] = await db.select().from(role).where(eq(role.organizationId, orgA.id)).limit(1);
    const [m] = await db
      .insert(membership)
      .values({ organizationId: orgA.id, userId, roleId: roleA!.id })
      .returning();
    const [branchB] = await db
      .select()
      .from(branch)
      .where(eq(branch.organizationId, orgB.id))
      .limit(1);
    expect(
      await pgError(
        db
          .insert(membershipBranch)
          .values({ organizationId: orgA.id, membershipId: m!.id, branchId: branchB!.id }),
      ),
    ).toBe("23503");
    expect(
      await pgError(
        db
          .insert(membershipBranch)
          .values({ organizationId: orgB.id, membershipId: m!.id, branchId: branchB!.id }),
      ),
    ).toBe("23503");
    // own-organization branch is accepted
    const [branchA] = await db
      .select()
      .from(branch)
      .where(eq(branch.organizationId, orgA.id))
      .limit(1);
    await db
      .insert(membershipBranch)
      .values({ organizationId: orgA.id, membershipId: m!.id, branchId: branchA!.id });
  });

  it("one membership per user per organization", async () => {
    const [roleA] = await db.select().from(role).where(eq(role.organizationId, orgA.id)).limit(1);
    expect(
      await pgError(
        db.insert(membership).values({ organizationId: orgA.id, userId, roleId: roleA!.id }),
      ),
    ).toBe("23505");
  });

  it("max discount must be 0–100%", async () => {
    const [roleB] = await db.select().from(role).where(eq(role.organizationId, orgB.id)).limit(1);
    expect(
      await pgError(
        db
          .insert(membership)
          .values({ organizationId: orgB.id, userId, roleId: roleB!.id, maxDiscountBp: 10_001 }),
      ),
    ).toBe("23514");
  });
});

describe("audit_event is append-only", () => {
  it("accepts inserts but blocks update, delete and truncate", async () => {
    const [ev] = await db
      .insert(auditEvent)
      .values({ organizationId: orgA.id, action: "test.event", data: { a: 1 } })
      .returning();
    expect(ev!.id).toBeGreaterThan(0);
    expect(
      await pgError(
        db.update(auditEvent).set({ action: "tampered" }).where(eq(auditEvent.id, ev!.id)),
      ),
    ).toBe("42501");
    expect(await pgError(db.delete(auditEvent).where(eq(auditEvent.id, ev!.id)))).toBe("42501");
    expect(await pgError(db.execute(dsql`truncate audit_event`))).toBe("42501");
    const [still] = await db.select().from(auditEvent).where(eq(auditEvent.id, ev!.id));
    expect(still!.action).toBe("test.event");
  });
});
