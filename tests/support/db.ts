import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { runMigrations } from "../../scripts/migrate";
import { testDatabaseUrl } from "./test-db";

/** Drop everything in the *_test database and re-apply all migrations from scratch. */
export async function resetTestDatabase(): Promise<void> {
  const url = testDatabaseUrl();
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(
      "drop schema if exists drizzle cascade; drop schema public cascade; create schema public;",
    );
  } finally {
    await sql.end();
  }
  await runMigrations(url);
}

export function openTestDb() {
  const sql = postgres(testDatabaseUrl(), { max: 5, onnotice: () => {} });
  return { sql, db: drizzle(sql, { schema }) };
}
