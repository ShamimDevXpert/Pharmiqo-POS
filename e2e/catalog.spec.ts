import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");
/** Row by its name cell (rows also hold a hidden edit dialog). */
const rowOf = (page: Page, table: string, name: string) =>
  page.locator(`#${table} tbody tr`, {
    has: page.locator('td[data-col="name"]', { hasText: name }),
  });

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

test.describe("categories and brands (M03.02)", () => {
  test("owner adds, edits and deletes a category", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const name = `Tablet ${tag}`;
    const code = `T-${tag}`;
    await signIn(page, "owner");
    await openNav(page, "Products", "Categories", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/categories$/);
    await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Add", exact: true }).click();
    const add = page.getByRole("dialog", { name: "Add category" });
    await add.getByLabel(/^Category code/).fill("bad code!");
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("Category name is required")).toBeVisible();
    await expect(add.getByText("Use up to 30 letters, digits, - _ / or .")).toBeVisible();
    await noSeriousA11y(page);
    await add.getByLabel(/^Category name/).fill(name);
    await add.getByLabel(/^Category code/).fill(code);
    await add.getByLabel("Description").fill("Solid oral dose");
    await page.screenshot({ path: `qa-artifacts/M03.02/category-dialog-${info.project.name}.png` });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Category added.");
    const row = rowOf(page, "categories-table", name);
    await expect(row).toContainText(code);
    await expect(row).toContainText("Solid oral dose");

    // Same name (different case) and same code are refused, with the message on the field.
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await add.getByLabel(/^Category name/).fill(name.toUpperCase());
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("This name is already used")).toBeVisible();
    await add.getByLabel(/^Category name/).fill(`${name} two`);
    await add.getByLabel(/^Category code/).fill(code.toLowerCase());
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("This code is already used")).toBeVisible();
    await add.getByRole("button", { name: "Close" }).click();

    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.02/categories-${info.project.name}.png`,
      fullPage: true,
    });

    await row.getByRole("button", { name: /^Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit category" });
    await expect(edit.getByLabel(/^Category name/)).toHaveValue(name);
    await edit.getByLabel("Description").fill("Tablets and caplets");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Category saved.");
    await expect(row).toContainText("Tablets and caplets");

    await row.getByRole("button", { name: /^Delete/ }).click();
    const confirm = page.getByRole("dialog", { name: "Delete" });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toHaveText("Category deleted.");
    await expect(rowOf(page, "categories-table", tag)).toHaveCount(0);
  });

  test("owner adds, edits and deletes a brand", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const name = `Demo Pharma ${tag}`;
    await signIn(page, "owner");
    await openNav(page, "Products", "Brands", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/brands$/);
    await expect(page.getByRole("heading", { name: "Brands", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Add", exact: true }).click();
    const add = page.getByRole("dialog", { name: "Add brand" });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("Brand name is required")).toBeVisible();
    await noSeriousA11y(page);
    await add.getByLabel(/^Brand name/).fill(name);
    await add.getByLabel("Note").fill("Local manufacturer");
    await page.screenshot({ path: `qa-artifacts/M03.02/brand-dialog-${info.project.name}.png` });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Brand added.");
    const row = rowOf(page, "brands-table", name);
    await expect(row).toContainText("Local manufacturer");

    await page.getByRole("button", { name: "Add", exact: true }).click();
    await add.getByLabel(/^Brand name/).fill(name.toLowerCase());
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("This name is already used")).toBeVisible();
    await add.getByRole("button", { name: "Close" }).click();

    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.02/brands-${info.project.name}.png`,
      fullPage: true,
    });

    await row.getByRole("button", { name: /^Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit brand" });
    await edit.getByLabel("Note").fill("Importer");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Brand saved.");
    await expect(row).toContainText("Importer");

    await row.getByRole("button", { name: /^Delete/ }).click();
    const confirm = page.getByRole("dialog", { name: "Delete" });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toHaveText("Brand deleted.");
    await expect(rowOf(page, "brands-table", tag)).toHaveCount(0);
  });

  test("cashier has no access", async ({ page }) => {
    await signIn(page, "cashier");
    for (const path of ["categories", "brands"]) {
      await page.goto(`/${path}`);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
      expect((await page.request.get(`/api/v1/${path}`)).status()).toBe(403);
    }
  });
});
