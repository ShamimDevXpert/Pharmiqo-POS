import { config } from "dotenv";

config({ path: ".env.local", quiet: true });

/** Refuse to run destructive test setup against anything but a *_test database. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!name.endsWith("_test")) {
    throw new Error(`Refusing to use database "${name}" for tests: name must end with _test`);
  }
  return url;
}
