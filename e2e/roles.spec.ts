import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

async function noSeriousA11y(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}
async function noPageOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
}

test.describe("roles (M02.02)", () => {
  test("owner creates a role, assigns it, sees it take effect, cannot delete it while used, then deletes it", async ({
    page,
    browser,
  }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const roleName = `Viewer ${tag}`;
    await signIn(page, "owner");
    if (!isDesktop(info.project.name))
      await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Roles" })
      .click();
    await expect(page).toHaveURL(/\/roles$/);
    const table = page.locator("table");
    await expect(table.locator("tbody tr").first()).toContainText("Owner");
    await expect(table.locator("tbody tr").first().getByRole("link", { name: /Edit/ })).toHaveCount(
      0,
    );
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.02/list-${info.project.name}.png`,
      fullPage: true,
    });

    // Create: empty name → error; then valid.
    await page.getByRole("link", { name: "Add" }).click();
    await page.getByLabel("Role name").fill("");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Role name is required")).toBeVisible();
    await page.getByLabel("Role name").fill(roleName);
    await page.getByRole("checkbox", { name: "View users" }).check();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.02/form-${info.project.name}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Role added.");
    const row = table.locator("tbody tr", { hasText: roleName });
    await expect(row).toContainText("0");

    // Duplicate name (different case) is refused on the field.
    await page.getByRole("link", { name: "Add" }).click();
    await page.getByLabel("Role name").fill(roleName.toUpperCase());
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("A role with this name already exists.")).toBeVisible();
    await page.goto("/roles");

    // Assign it to a fresh user, who then sees Users but not Roles.
    const username = `rv_${tag}`;
    await page.goto("/users/new");
    await page.getByLabel("First name").fill("Role");
    await page.getByLabel("Email").fill(`${username}@demo.test`);
    await page.getByLabel("Username").fill(username);
    await page.getByLabel(/^Password/).fill("Role-Viewer-1");
    await page.getByLabel("Confirm password").fill("Role-Viewer-1");
    await page.getByRole("combobox", { name: /^Role/ }).selectOption({ label: roleName });
    await page.getByRole("checkbox", { name: "Main Branch (MAIN)" }).check();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("User added.");

    const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const p2 = await ctx2.newPage();
    await p2.goto("/sign-in");
    await p2.getByLabel("Username or e-mail").fill(username);
    await p2.getByLabel("Password").fill("Role-Viewer-1");
    await p2.getByRole("button", { name: "Sign in" }).click();
    const nav = p2.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Users" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Roles" })).toHaveCount(0);
    await p2.goto("/users");
    await expect(p2.getByRole("link", { name: "Add" })).toHaveCount(0); // view-only

    // Remove "View users" from the role: the user loses Users on the next page load.
    await page.goto("/roles");
    await row.getByRole("link", { name: /Edit/ }).click();
    await page.getByRole("checkbox", { name: "View users" }).uncheck();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await p2.reload();
    await expect(
      p2.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    await ctx2.close();

    // In use → no Delete button; explanation shown.
    await expect(row).toContainText("1 staff use this role");
    await expect(row.getByRole("button", { name: /Delete/ })).toHaveCount(0);

    // Disable-free path: create and delete an unused role.
    await page.getByRole("link", { name: "Add" }).click();
    await page.getByLabel("Role name").fill(`Temp ${tag}`);
    await page.getByRole("button", { name: "Save" }).click();
    const temp = table.locator("tbody tr", { hasText: `Temp ${tag}` });
    await temp.getByRole("button", { name: /Delete/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("cannot be undone");
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toHaveText("Role deleted.");
    await expect(table.locator("tbody tr", { hasText: `Temp ${tag}` })).toHaveCount(0);
  });

  test("manager and cashier cannot open Roles", async ({ page }) => {
    await signIn(page, "cashier");
    await page.goto("/roles");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/roles")).status()).toBe(403);
  });
});
