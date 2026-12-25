/**
 * Database step of a production deployment; runs before `next build` (see vercel.json).
 * 1. Applies pending migrations (forward-only, never drops data).
 * 2. On a database with no organization yet, creates the first business, its location and the
 *    Owner login from the SETUP_* variables. An existing organization is never changed.
 *
 * On Vercel it only runs for production, so a preview build can never touch the live database.
 * Uses DATABASE_URL_UNPOOLED when set: migrations need a direct connection, not a pooler.
 */
import { config } from "dotenv";
import { z } from "zod";
import { runMigrations } from "./migrate";

const Setup = z.object({
  SETUP_ORG_NAME: z.string().trim().min(1),
  SETUP_ORG_NAME_BN: z.string().trim().min(1).optional(),
  SETUP_BRANCH_NAME: z.string().trim().min(1).default("Main Branch"),
  SETUP_BRANCH_ADDRESS: z.string().trim().min(1).optional(),
  SETUP_BRANCH_PHONE: z.string().trim().min(1).optional(),
  SETUP_OWNER_NAME: z.string().trim().min(1),
  SETUP_OWNER_USERNAME: z.string().trim().min(3),
  SETUP_OWNER_EMAIL: z.string().trim().email(),
  SETUP_OWNER_PASSWORD: z.string().min(12),
});

async function main() {
  config({ path: ".env.local", quiet: true });
  if (process.env.VERCEL && process.env.VERCEL_ENV !== "production") {
    console.log("Not a production deployment: database left alone.");
    return;
  }
  const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  await runMigrations(url);
  console.log("Migrations applied.");

  // The rest of the app reads DATABASE_URL.
  process.env.DATABASE_URL = url;
  const { getDb } = await import("../src/server/db/client");
  const { membership, organization, role } = await import("../src/server/db/schema");
  const { and, eq } = await import("drizzle-orm");
  const db = getDb();

  // Finished means an Owner exists, so a setup that failed half-way is completed by the next run.
  const [owner] = await db
    .select({ id: membership.id })
    .from(membership)
    .innerJoin(role, eq(role.id, membership.roleId))
    .where(and(eq(role.name, "Owner"), eq(role.isSystem, true)))
    .limit(1);
  if (owner) {
    console.log("Business already set up: nothing to create.");
    return;
  }

  const parsed = Setup.safeParse(process.env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`No business exists yet and these setup variables are missing or bad: ${keys}`);
  }
  const s = parsed.data;
  const others = await db.select({ name: organization.name }).from(organization).limit(2);
  if (others.some((o) => o.name !== s.SETUP_ORG_NAME)) {
    throw new Error("A different business without an Owner exists: use `npm run owner:create`");
  }
  const { ensureOrganization } = await import("../src/server/domain/organization");
  const { createStaff } = await import("../src/server/auth/staff");
  const org = await ensureOrganization(db, {
    name: s.SETUP_ORG_NAME,
    nameBn: s.SETUP_ORG_NAME_BN,
    branches: [
      {
        code: "MAIN",
        name: s.SETUP_BRANCH_NAME,
        address: s.SETUP_BRANCH_ADDRESS,
        phone: s.SETUP_BRANCH_PHONE,
      },
    ],
  });
  await createStaff({
    organizationId: org.id,
    name: s.SETUP_OWNER_NAME,
    email: s.SETUP_OWNER_EMAIL,
    username: s.SETUP_OWNER_USERNAME,
    password: s.SETUP_OWNER_PASSWORD,
    roleName: "Owner",
    allBranches: true,
  });
  console.log("First business and Owner login created.");
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error("Database step failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
