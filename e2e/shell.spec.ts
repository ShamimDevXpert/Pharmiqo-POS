import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { dhakaToday, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

test.describe("app shell", () => {
  test("owner: header date, branch switch persists, nav, a11y, no overflow", async ({
    page,
  }, info) => {
    await signIn(page, "owner");
    await expect(page.getByRole("heading", { name: "Welcome, Owner Demo" })).toBeVisible();

    await expect(page.getByTestId("business-date")).toHaveText(dhakaToday());

    // While the page is replaced after a branch switch, the old card can still be in the document
    // for a moment (hidden); only the card the user sees is checked.
    const branchCard = page.locator("section:visible", { hasText: "Working branch" });
    await expect(branchCard).toContainText("Main Branch");
    const select = page.getByRole("combobox", { name: "Branch" });
    await expect(select.locator("option")).toHaveText(["Main Branch", "Second Branch"]);
    await select.selectOption({ label: "Second Branch" });
    await expect(branchCard).toContainText("Second Branch");
    await page.reload();
    await expect(branchCard).toContainText("Second Branch");
    await select.selectOption({ label: "Main Branch" });
    await expect(branchCard).toContainText("Main Branch");

    if (isDesktop(info.project.name)) {
      const home = page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Home" });
      await expect(home).toHaveAttribute("aria-current", "page");
    }

    const overflow = await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );

    await page.screenshot({ path: `qa-artifacts/M01.05/dashboard-${info.project.name}.png` });
  });

  test("desktop sidebar collapses and the choice survives reload", async ({ page }, info) => {
    test.skip(!isDesktop(info.project.name), "desktop-only control");
    await signIn(page, "owner");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    const home = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Home" });
    await expect(home).toHaveAttribute("title", "Home");
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.screenshot({ path: `qa-artifacts/M01.05/collapsed-${info.project.name}.png` });
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  });

  test("tablet/phone drawer opens, takes focus, closes with Escape", async ({ page }, info) => {
    test.skip(isDesktop(info.project.name), "drawer is for < 1024 px");
    await signIn(page, "owner");
    await page.getByRole("button", { name: "Open menu" }).click();
    const drawerClose = page.getByRole("button", { name: "Close menu" }).last();
    await expect(drawerClose).toBeFocused();
    await page.screenshot({ path: `qa-artifacts/M01.05/drawer-${info.project.name}.png` });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Close menu" })).toHaveCount(0);
  });

  test("single-branch cashier sees their branch without a switcher", async ({ page }) => {
    await signIn(page, "main_cashier");
    await expect(page.getByRole("combobox", { name: "Branch" })).toHaveCount(0);
    await expect(page.locator("section", { hasText: "Working branch" })).toContainText(
      "Main Branch",
    );
  });

  test("unassigned staff see a clear no-branch warning", async ({ page }) => {
    await signIn(page, "unassigned");
    await expect(
      page.getByRole("status").filter({ hasText: "not assigned to any branch" }),
    ).toBeVisible();
  });

  test("role without dashboard permission gets the forbidden state and no nav entry", async ({
    page,
  }) => {
    await signIn(page, "noaccess");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Home" })).toHaveCount(0);
  });

  test("user menu shows role and signs out (keyboard)", async ({ page }) => {
    await signIn(page, "owner");
    const menuButton = page.getByRole("button", { name: "Account menu" });
    await menuButton.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toContainText("owner@demo.test");
    await expect(menu).toContainText("Owner");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await menuButton.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });

  test("offline banner appears when the connection drops", async ({ page, context }) => {
    await signIn(page, "owner");
    await context.setOffline(true);
    await expect(page.getByRole("status").filter({ hasText: "You are offline" })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: "You are offline" })).toHaveCount(0);
  });

  test("unknown route shows not-found", async ({ page }) => {
    await page.goto("/does-not-exist");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});
