import { resetTestDatabase } from "./db";

export default async function setup() {
  await resetTestDatabase(); // fresh schema from migrations for every integration run
}
