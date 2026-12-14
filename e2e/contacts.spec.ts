import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

async function noSeriousA11y(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}
async function noPageOverflow(page: Page) {
  expect(
    await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    ),
  ).toBeLessThanOrEqual(0);
}

test.describe("contacts (M02.04)", () => {
  test("owner manages a customer group and a customer in it", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const groupName = `Regular ${tag}`;
    const first = `Rahim ${tag}`;
    await signIn(page, "owner");

    // Customer group via dialog.
    await openNav(page, "Contacts", "Customer Groups", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/customer-groups$/);
    await page.getByRole("button", { name: "Add" }).click();
    const gd = page.getByRole("dialog", { name: "Add customer group" });
    await gd.getByLabel("Discount (%)").fill("150");
    await gd.getByRole("button", { name: "Save" }).click();
    await expect(gd.getByText("Group name is required")).toBeVisible();
    await expect(gd.getByText("Enter 0–100 with at most 2 decimals")).toBeVisible();
    await noSeriousA11y(page);
    await gd.getByLabel("Customer group name").fill(groupName);
    await gd.getByLabel("Discount (%)").fill("5");
    await gd.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Customer group added.");
    await expect(page.locator("#groups-table tbody tr", { hasText: groupName })).toContainText(
      "5.00",
    );
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.04/groups-${info.project.name}.png`,
      fullPage: true,
    });

    // Customer: validation first, then a valid save.
    await page.goto("/customers");
    await expect(page.getByRole("heading", { name: "Customers", level: 1 })).toBeVisible();
    await expect(page.locator("#customers-table")).toContainText("Walk-in Customer");
    await page.getByRole("link", { name: "Add", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add contact" })).toBeVisible();
    await page.getByLabel(/^Mobile/).fill("123");
    await page.getByLabel(/^Credit limit/).fill("-1");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("form [role=alert]")).toHaveText(
      "Please fix the highlighted fields.",
    );
    await expect(page.getByText("First name is required")).toBeVisible();
    await expect(page.getByText("Enter a Bangladesh phone like 01712345678")).toBeVisible();
    await noSeriousA11y(page);
    await page.screenshot({
      path: `qa-artifacts/M02.04/form-${info.project.name}.png`,
      fullPage: true,
    });
    await page.getByLabel(/^First name/).fill(first);
    await page.getByLabel(/^Mobile/).fill("01712345678");
    await page.getByLabel(/^Credit limit/).fill("1250.50");
    await page.getByLabel("Customer group").selectOption({ label: groupName });
    await page.getByLabel(/^Pay term$/).fill("15");
    await page.getByLabel("Pay term unit").selectOption("days");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Contact added.");
    await expect(page.getByRole("heading", { name: first, level: 1 })).toBeVisible();
    await expect(page.locator("dl")).toContainText("৳1,250.50");
    await expect(page.locator("dl")).toContainText(groupName);
    await expect(page.locator("dl")).toContainText("15 Days");

    // Group filter in the list.
    await page.goto("/customers");
    await page.getByRole("combobox", { name: "Customer Group" }).selectOption({ label: groupName });
    await page.getByRole("button", { name: "Apply" }).click();
    const rows = page.locator("#customers-table tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(first);
    await expect(rows.first()).toContainText(/CO\d{4}/);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.04/customers-${info.project.name}.png`,
      fullPage: true,
    });

    // Edit, then deactivate.
    await rows.first().getByRole("link", { name: /^Edit/ }).click();
    await page.getByLabel(/^Last name/).fill("Uddin");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Contact saved.");
    await page.goto("/customers?status=active");
    const row = page.locator("#customers-table tbody tr", { hasText: first });
    await row.getByRole("button", { name: /^Deactivate/ }).click();
    await page
      .getByRole("dialog", { name: "Deactivate" })
      .getByRole("button", { name: "Deactivate" })
      .click();
    await expect(page.locator("#customers-table tbody tr", { hasText: first })).toHaveCount(0);
    await page.goto("/customers?status=inactive");
    await expect(page.locator("#customers-table tbody tr", { hasText: first })).toContainText(
      "Inactive",
    );
  });

  test("owner adds a supplier business and exports suppliers", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const business = `Square Pharma ${tag}`;
    await signIn(page, "owner");
    await openNav(page, "Contacts", "Suppliers", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/suppliers$/);
    await page.getByRole("link", { name: "Add", exact: true }).click();
    // Suppliers default to Business; customer-only fields are absent.
    await expect(page.getByLabel("Business", { exact: true })).toBeChecked();
    await expect(page.getByLabel(/^Credit limit/)).toHaveCount(0);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Business name is required")).toBeVisible();
    await page.getByLabel(/^Business name/).fill(business);
    await page.getByLabel(/^Mobile/).fill("01812345678");
    await page.getByLabel(/^Tax number/).fill("BIN-0001");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Contact added.");
    await page.goto("/suppliers");
    const row = page.locator("#suppliers-table tbody tr", { hasText: business });
    await expect(row).toContainText("BIN-0001");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.04/suppliers-${info.project.name}.png`,
      fullPage: true,
    });
    const [csv] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Export to CSV" }).click(),
    ]);
    expect(csv.suggestedFilename()).toMatch(/^suppliers-\d{4}-\d{2}-\d{2}\.csv$/);
  });

  test("cashier sees customers only", async ({ page }, info) => {
    await signIn(page, "cashier");
    if (!isDesktop(info.project.name))
      await page.getByRole("button", { name: "Open menu" }).click();
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    const group = nav.getByRole("button", { name: "Contacts" });
    if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
    await expect(nav.getByRole("link", { name: "Customers" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Suppliers" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Customer Groups" })).toHaveCount(0);
    await page.goto("/suppliers");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    await page.goto("/customers");
    // The walk-in customer is shown but has no edit, deactivate or delete actions.
    const walkIn = page.locator("#customers-table tbody tr", { hasText: "Walk-in Customer" });
    await expect(walkIn.getByRole("link", { name: /^View/ })).toBeVisible();
    await expect(walkIn.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
    await expect(walkIn.getByRole("button")).toHaveCount(0);
    expect((await page.request.get("/api/v1/contacts?side=supplier")).status()).toBe(403);
  });
});
