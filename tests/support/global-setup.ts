import { testDatabaseUrl } from "./test-db";

export default async function setup() {
  testDatabaseUrl(); // fail fast before any test touches a database
}
