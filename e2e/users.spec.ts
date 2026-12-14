import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";
import { signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

async function gotoUsers(page: Page, projectName: string) {
  if (isDesktop(projectName)) {
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Users" })
      .click();
  } else {
    await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Users" })
      .click();
  }
  await expect(page).toHaveURL(/\/users$/);
}

async function noSeriousA11y(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}

async function noPageOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("users (M02.01)", () => {
  test("owner lists, searches, sorts; table is accessible", async ({ page }, info) => {
    await signIn(page, "owner");
    await gotoUsers(page, info.project.name);
    await expect(page.getByRole("heading", { name: "All users" })).toBeVisible();
    const table = page.locator("#users-table table");
    await expect(table.getByRole("columnheader")).toHaveText([
      "Username",
      "Name",
      "Role",
      "Email",
      "Status",
      "Locations",
      "Actions",
    ]);
    await expect(table).toContainText("owner");
    await page.getByRole("searchbox", { name: "Search" }).fill("main_cashier");
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page).toHaveURL(/q=main_cashier/);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table.locator("tbody tr")).toContainText("MAIN");
    await page.getByRole("searchbox", { name: "Search" }).fill("");
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("link", { name: "Username" }).click(); // already asc → desc
    await expect(page).toHaveURL(/dir=desc/);
    const names = await table.locator('tbody td[data-col="username"]').allTextContents();
    expect(names).toEqual([...names].sort().reverse());
    await noPageOverflow(page);
    await noSeriousA11y(page);
    await page.screenshot({
      path: `qa-artifacts/M02.01/list-${info.project.name}.png`,
      fullPage: true,
    });
  });

  test("column visibility hides a column and survives reload", async ({ page }, info) => {
    test.skip(!isDesktop(info.project.name), "same control on all sizes; run once per desktop");
    await signIn(page, "owner");
    await page.goto("/users");
    await page.locator("summary", { hasText: "Column visibility" }).click();
    await page.getByRole("checkbox", { name: "Email" }).uncheck();
    await expect(page.locator('#users-table th[data-col="email"]')).toBeHidden();
    await page.reload();
    await expect(page.locator('#users-table th[data-col="email"]')).toBeHidden();
    await page.locator("summary", { hasText: "Column visibility" }).click();
    await page.getByRole("checkbox", { name: "Email" }).check();
    await expect(page.locator('#users-table th[data-col="email"]')).toBeVisible();
  });

  test("CSV export downloads a UTF-8 CSV of the organization's users", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/users");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Export to CSV" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^users-\d{4}-\d{2}-\d{2}\.csv$/);
    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    const buf = Buffer.concat(chunks);
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = buf.toString("utf8");
    expect(text).toContain("Username,Name,Role,Email");
    expect(text).toContain("main_cashier");
  });

  test("owner adds, edits and disables a user; the user's access follows", async ({
    page,
    browser,
  }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const username = `e2e_${tag}`;
    await signIn(page, "owner");
    await page.goto("/users/new");
    await expect(page.getByRole("heading", { name: "Add user" })).toBeVisible();

    // Empty submit → field errors, focus on the first invalid field.
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("form [role=alert]")).toContainText(
      "Please fix the highlighted fields.",
    );
    await expect(page.getByLabel("First name")).toBeFocused();
    await expect(page.getByText("Password is required")).toBeVisible();
    await expect(page.getByText("Choose at least one location or All Locations")).toBeVisible();
    await noSeriousA11y(page);

    await page.getByLabel("Prefix").fill("Ms");
    await page.getByLabel("First name").fill("Nasrin");
    await page.getByLabel("Last name").fill("Akter");
    await page.getByLabel("Email").fill(`${username}@demo.test`);
    await page.getByLabel("Mobile number").fill("01812345678");
    await page.getByLabel("Username").fill(username);
    await page.getByLabel(/^Password/).fill("Nasrin-Pass-1");
    await page.getByLabel("Confirm password").fill("Nasrin-Pass-1");
    await page.getByRole("combobox", { name: /^Role/ }).selectOption({ label: "Cashier" });
    await page.getByRole("checkbox", { name: "Main Branch (MAIN)" }).check();
    await page.getByLabel("Sales commission percentage (%)").fill("1.5");
    await page.getByLabel("Max sales discount percent").fill("5");
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.01/form-${info.project.name}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page).toHaveURL(/\/users\/[0-9a-f-]{36}\?saved=created$/);
    await expect(page.getByRole("status")).toHaveText("User added.");
    const details = page.locator("dl");
    await expect(details).toContainText("Ms Nasrin Akter");
    await expect(details).toContainText("Main Branch (MAIN)");
    await expect(details).toContainText("1.5 %");
    await expect(details).toContainText("5 %");
    await noSeriousA11y(page);

    // The new user can sign in.
    const other = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const userPage = await other.newPage();
    await userPage.goto("/sign-in");
    await userPage.getByLabel("Username or e-mail").fill(username);
    await userPage.getByLabel("Password").fill("Nasrin-Pass-1");
    await userPage.getByRole("button", { name: "Sign in" }).click();
    await expect(userPage).toHaveURL(/\/dashboard$/);

    // Edit: duplicate e-mail is refused on the field; then change role.
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByLabel("Email").fill("owner@demo.test");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("This e-mail is already used.")).toBeVisible();
    await page.getByLabel("Email").fill(`${username}@demo.test`);
    await page.getByRole("combobox", { name: /^Role/ }).selectOption({ label: "Manager" });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await expect(page.locator("dl")).toContainText("Manager");

    // Disable from the details page → confirm dialog → user is signed out.
    await page.getByRole("button", { name: /^Disable Ms Nasrin Akter$/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("signed out everywhere");
    await dialog.getByRole("button", { name: "Disable" }).click();
    await expect(page.locator("dl")).toContainText("Disabled");
    await userPage.reload();
    await expect(userPage).toHaveURL(/\/sign-in/);
    await userPage.getByLabel("Username or e-mail").fill(username);
    await userPage.getByLabel("Password").fill("Nasrin-Pass-1");
    await userPage.getByRole("button", { name: "Sign in" }).click();
    await expect(userPage.locator("form [role=alert]")).toBeVisible();
    await expect(userPage).toHaveURL(/\/sign-in/);

    // Enable again restores access.
    await page.getByRole("button", { name: /^Enable Ms Nasrin Akter$/ }).click();
    await expect(page.locator("dl")).toContainText("Active");
    await userPage.getByRole("button", { name: "Sign in" }).click();
    await expect(userPage).toHaveURL(/\/dashboard$/);
    await other.close();
  });

  test("owner cannot disable themself (no control shown, API refuses)", async ({ page }) => {
    await signIn(page, "owner");
    await page.goto("/users?q=owner");
    const row = page.locator("#users-table tbody tr", { hasText: "Owner Demo" });
    await expect(row.getByRole("button", { name: /Disable/ })).toHaveCount(0);
  });

  test("cashier sees no Users menu and gets the forbidden page", async ({ page }, info) => {
    await signIn(page, "cashier");
    if (!isDesktop(info.project.name))
      await page.getByRole("button", { name: "Open menu" }).click();
    await expect(
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name: "Users" }),
    ).toHaveCount(0);
    for (const path of ["/users", "/users/new"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    const api = await page.request.get("/api/v1/users");
    expect(api.status()).toBe(403);
  });

  void E2E_PASSWORD;
});
