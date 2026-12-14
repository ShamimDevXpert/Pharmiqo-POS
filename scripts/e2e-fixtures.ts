/**
 * Rebuild the *_test database with synthetic users for Playwright.
 * Run with: tsx --conditions=react-server scripts/e2e-fixtures.ts
 */
import { config } from "dotenv";
import postgres from "postgres";
import { runMigrations } from "./migrate";
import { DEMO_ORG, seed } from "./seed";

config({ path: ".env.local", quiet: true });

export const E2E_PASSWORD = "E2e-Password-2026";

async function main() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("TEST_DATABASE_URL must point at a *_test database");
  process.env.DATABASE_URL = url;

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql.unsafe(
    "drop schema if exists drizzle cascade; drop schema public cascade; create schema public;",
  );
  await sql.end();
  await runMigrations(url);
  const org = await seed(url);

  const { createStaff } = await import("../src/server/auth/staff");
  const { getDb } = await import("../src/server/db/client");
  const { membership } = await import("../src/server/db/schema");
  const { eq } = await import("drizzle-orm");

  await createStaff({
    organizationId: org.id,
    name: "Owner Demo",
    email: "owner@demo.test",
    username: "owner",
    password: E2E_PASSWORD,
    roleName: "Owner",
    allBranches: true,
  });
  await createStaff({
    organizationId: org.id,
    name: "Cashier Demo",
    email: "cashier@demo.test",
    username: "cashier",
    password: E2E_PASSWORD,
    roleName: "Cashier",
    allBranches: true,
  });
  const disabled = await createStaff({
    organizationId: org.id,
    name: "Former Staff",
    email: "former@demo.test",
    username: "former",
    password: E2E_PASSWORD,
    roleName: "Cashier",
    allBranches: true,
  });
  await getDb()
    .update(membership)
    .set({ status: "disabled" })
    .where(eq(membership.userId, disabled.id));
  console.log(`E2E fixtures ready for ${DEMO_ORG.name}`);
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
