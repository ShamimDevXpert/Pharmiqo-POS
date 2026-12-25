/**
 * Private admin setup: create the first Owner login for an organization.
 * The password is read from OWNER_PASSWORD (never a CLI argument, so it stays out of shell history).
 *
 *   OWNER_PASSWORD='…' npm run owner:create -- --org "Pharmacy Name" --name "Owner Name" \
 *     --email owner@example.com --username owner
 */
import { config } from "dotenv";
import { parseArgs } from "node:util";

config({ path: ".env.local", quiet: true });

async function main() {
  const { values } = parseArgs({
    options: {
      org: { type: "string" },
      name: { type: "string" },
      email: { type: "string" },
      username: { type: "string" },
    },
  });
  const password = process.env.OWNER_PASSWORD;
  if (!values.org || !values.name || !values.email || !values.username || !password) {
    throw new Error("Required: --org --name --email --username and OWNER_PASSWORD env");
  }
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("../src/server/db/client");
  const { organization } = await import("../src/server/db/schema");
  const { createStaff } = await import("../src/server/auth/staff");
  const [org] = await getDb().select().from(organization).where(eq(organization.name, values.org));
  if (!org) throw new Error(`Organization "${values.org}" not found (run the seed or setup first)`);
  const u = await createStaff({
    organizationId: org.id,
    name: values.name,
    email: values.email,
    username: values.username,
    password,
    roleName: "Owner",
    allBranches: true,
  });
  console.log(`Owner login created for ${u.email}`);
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error("Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
