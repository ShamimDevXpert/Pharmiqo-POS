import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";

test.describe("staff sign-in", () => {
  test("public entry links to sign-in, which shows the exact tagline", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Staff sign in" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(
      page.getByText("Smarter Pharmacy. Simpler Business.", { exact: true }),
    ).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );
  });

  test("owner signs in with username, reaches dashboard, signs out", async ({ page }, info) => {
    await page.goto("/sign-in");
    await page.getByLabel("Username or e-mail").fill("owner");
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Welcome, Owner Demo" })).toBeVisible();
    await page.screenshot({ path: `qa-artifacts/M01.03/dashboard-${info.project.name}.png` });
    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test("e-mail sign-in works and keyboard-only submission works", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Username or e-mail").fill("CASHIER@demo.test");
    await page.keyboard.press("Tab");
    await page.keyboard.type(E2E_PASSWORD);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("wrong password shows a generic error and stays on sign-in", async ({ page }, info) => {
    await page.goto("/sign-in");
    await page.getByLabel("Username or e-mail").fill("owner");
    await page.getByLabel("Password").fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("form [role=alert]")).toHaveText(
      "Username/e-mail or password is incorrect.",
    );
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.screenshot({ path: `qa-artifacts/M01.03/sign-in-error-${info.project.name}.png` });
  });

  test("empty form is rejected client-side without a request", async ({ page }) => {
    await page.goto("/sign-in");
    let authCalls = 0;
    page.on("request", (r) => {
      if (r.url().includes("/api/auth/sign-in")) authCalls++;
    });
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("form [role=alert]")).toContainText("Enter your username or e-mail");
    expect(authCalls).toBe(0);
  });

  test("a disabled staff member cannot sign in", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByLabel("Username or e-mail").fill("former");
    await page.getByLabel("Password").fill(E2E_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("form [role=alert]")).toHaveText(
      "This account cannot sign in. Ask your manager.",
    );
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test("dashboard requires a session", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});
