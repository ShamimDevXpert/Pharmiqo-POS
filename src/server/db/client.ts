import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/server/env";
import * as schema from "./schema";

type Db = ReturnType<typeof drizzle<typeof schema>>;

const globalForDb = globalThis as unknown as { pharmiqoSql?: postgres.Sql; pharmiqoDb?: Db };

function create() {
  const sql = postgres(env().DATABASE_URL, { max: 10, prepare: true });
  return { sql, db: drizzle(sql, { schema }) };
}

/** Single pooled connection per server process (survives dev hot reload). */
export function getDb(): Db {
  if (!globalForDb.pharmiqoDb) {
    const { sql, db } = create();
    globalForDb.pharmiqoSql = sql;
    globalForDb.pharmiqoDb = db;
  }
  return globalForDb.pharmiqoDb;
}
