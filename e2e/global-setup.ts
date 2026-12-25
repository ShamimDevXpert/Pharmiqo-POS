import { execFileSync } from "node:child_process";

export default function globalSetup() {
  execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/e2e-fixtures.ts"], {
    stdio: "inherit",
    env: process.env,
  });
}
