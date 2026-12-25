/**
 * Synthetic development data. Fictional names only — never real customers or suppliers.
 * Refuses to run when NODE_ENV=production. Safe to re-run (adds only what is missing).
 */
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../src/server/db/schema";
import { ensureOrganization } from "../src/server/domain/organization";

export const DEMO_ORG = {
  name: "Nirvana Demo Pharmacy",
  nameBn: "নির্বাণ ডেমো ফার্মেসি",
  branches: [
    {
      code: "MAIN",
      name: "Main Branch",
      nameBn: "প্রধান শাখা",
      address: "House 1, Road 1, Demo Area, Dhaka",
    },
    {
      code: "B2",
      name: "Second Branch",
      nameBn: "দ্বিতীয় শাখা",
      address: "House 2, Road 2, Demo Area, Dhaka",
    },
  ],
};

export async function seed(url: string) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(sql, { schema });
    return await ensureOrganization(db, DEMO_ORG);
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  config({ path: ".env.local", quiet: true });
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to seed demo data in production.");
    process.exit(1);
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  seed(url)
    .then((org) => console.log(`Seeded organization ${org.name}`))
    .catch((err: unknown) => {
      console.error("Seed failed:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
