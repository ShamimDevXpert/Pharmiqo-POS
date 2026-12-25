import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");
const rowOf = (page: Page, name: string) =>
  page.locator("#products-table tbody tr", {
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

/** Catalog rows the product form needs, created through the API as the signed-in owner. */
async function seedCatalog(page: Page, baseURL: string, tag: string) {
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, { data, headers: { origin: baseURL } });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string };
  };
  const tablet = await post("/api/v1/units", {
    name: `Tablet ${tag}`,
    shortName: "Tab",
    allowDecimal: false,
  });
  const strip = await post("/api/v1/units", {
    name: `Strip ${tag}`,
    shortName: "Strp",
    allowDecimal: false,
    baseUnitId: tablet.id,
    baseMultiplier: "10",
  });
  const category = await post("/api/v1/categories", { name: `Analgesic ${tag}` });
  const brand = await post("/api/v1/brands", { name: `Demo Pharma ${tag}` });
  return async () => {
    for (const path of [
      `/api/v1/units/${strip.id}`,
      `/api/v1/units/${tablet.id}`,
      `/api/v1/categories/${category.id}`,
      `/api/v1/brands/${brand.id}`,
    ]) {
      expect((await page.request.delete(path, { headers: { origin: baseURL } })).status()).toBe(
        204,
      );
    }
  };
}

test.describe("products (M03.03)", () => {
  test("owner adds, searches, edits, deactivates and deletes a product", async ({
    page,
    baseURL,
  }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const name = `Paraxin ${tag}`;
    const barcode = `PACK-${tag}`;
    await signIn(page, "owner");
    const cleanup = await seedCatalog(page, baseURL!, tag);

    await openNav(page, "Products", "List Products", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/products$/);
    await expect(page.getByRole("heading", { name: "Products", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "Add", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Add new product" })).toBeVisible();

    // Every missing field is reported at once, on its field.
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      "Please fix the highlighted fields.",
    );
    await expect(page.getByText("Product name is required")).toBeVisible();
    await expect(page.getByText("Choose a unit", { exact: true }).last()).toBeVisible();
    await expect(page.getByText("Selling price is required")).toBeVisible();
    await expect(page.getByLabel(/^Product name/)).toBeFocused();
    await noSeriousA11y(page);

    await page.getByLabel(/^Product name/).fill(name);
    await page.getByLabel("Generic name").fill("Paracetamol");
    await page.getByLabel("Strength").fill("500 mg");
    await page.getByLabel("Category").selectOption({ label: `Analgesic ${tag}` });
    await page.getByLabel("Brand / manufacturer").selectOption({ label: `Demo Pharma ${tag}` });
    // Only plain units can be the stock unit.
    const stockUnit = page.getByLabel(/^Stock unit/);
    await expect(stockUnit.locator("option", { hasText: `Strip ${tag}` })).toHaveCount(0);
    await stockUnit.selectOption({ label: `Tablet ${tag} (Tab)` });
    await page.getByLabel("Alert quantity").fill("50");
    await page.getByLabel("Shelf / rack").fill("A-3");

    // The pack size is suggested from the unit and can be changed per product.
    await page.getByRole("button", { name: "Add pack size" }).click();
    await page.getByLabel("Pack unit 1").selectOption({ label: `Strip ${tag} (Strp)` });
    await expect(page.getByLabel("Stock units in one pack 1")).toHaveValue("10");
    await page.getByLabel("Stock units in one pack 1").fill("14");

    await page.getByLabel(/^Purchase price/).fill("0.80");
    await page.getByLabel(/^Selling price/).fill("0.60");
    await expect(page.getByText("Selling price is below the purchase price")).toBeVisible();
    await page.getByLabel(/^Selling price/).fill("1.20");
    await expect(page.getByText("50 %", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Add barcode" }).click();
    await page.getByLabel("Barcode 1", { exact: true }).fill(barcode);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.03/form-${info.project.name}.png`,
      fullPage: true,
    });
    await page.getByRole("button", { name: "Save" }).click();

    await expect(page.getByRole("status")).toHaveText("Product added.");
    await expect(page.getByRole("heading", { name: `${name} 500 mg`, level: 1 })).toBeVisible();
    const details = page.locator("dl").first();
    await expect(details).toContainText(`Strip ${tag} of 14 Tab`);
    await expect(details).toContainText("৳16.80"); // 14 × ৳1.20
    await expect(details).toContainText("৳1.20 / Tab");
    await expect(details).toContainText("৳0.80 / Tab");
    await expect(details).toContainText("50 %");
    await expect(details).toContainText(barcode);
    const sku = (
      await details.locator("div", { hasText: /^SKU/ }).locator("dd").first().innerText()
    ).trim();
    expect(sku).toMatch(/^\d{4,}$/);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.03/view-${info.project.name}.png`,
      fullPage: true,
    });

    // A second product cannot take the first one's barcode as its SKU.
    await page.goto("/products/new");
    await page.getByLabel(/^Product name/).fill(`Clash ${tag}`);
    await page.getByLabel("SKU").fill(barcode.toLowerCase());
    await page.getByLabel(/^Stock unit/).selectOption({ label: `Tablet ${tag} (Tab)` });
    await page.getByLabel(/^Selling price/).fill("2");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("This code already belongs to another product")).toBeVisible();
    await expect(page.getByLabel("SKU")).toBeFocused();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/products$/);

    // Found by its extra barcode; the list shows the pack size and both prices.
    await page.getByRole("searchbox", { name: "Search" }).fill(barcode);
    await page.getByRole("search").getByRole("button", { name: "Search" }).click();
    const row = rowOf(page, name);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Paracetamol");
    await expect(row).toContainText(`Strip ${tag} = 14`);
    await expect(row.locator('td[data-col="sellingPrice"]')).toHaveText("৳1.20");
    await expect(row.locator('td[data-col="purchasePrice"]')).toHaveText("৳0.80");
    await expect(row.locator('td[data-col="sku"]')).toHaveText(sku);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.03/list-${info.project.name}.png`,
      fullPage: true,
    });

    // Edit the price; the SKU stays.
    await row.getByRole("link", { name: /^Edit/ }).click();
    await expect(page.getByLabel("SKU")).toHaveValue(sku);
    await expect(page.getByLabel("Stock units in one pack 1")).toHaveValue("14");
    await page.getByLabel(/^Selling price/).fill("1.50");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Product saved.");
    await expect(page.locator("dl").first()).toContainText("৳1.50 / Tab");
    await expect(page.locator("dl").first()).toContainText(sku);

    // Deactivate, then delete from the list.
    await page.goto(`/products?q=${encodeURIComponent(barcode)}`);
    await row.getByRole("button", { name: /^Deactivate/ }).click();
    await page
      .getByRole("dialog", { name: "Deactivate" })
      .getByRole("button", { name: "Deactivate" })
      .click();
    await expect(row.locator('td[data-col="status"]')).toHaveText("Inactive");
    await row.getByRole("button", { name: /^Delete/ }).click();
    await page
      .getByRole("dialog", { name: "Delete" })
      .getByRole("button", { name: "Delete" })
      .click();
    await expect(page.getByRole("status")).toHaveText("Product deleted.");
    await expect(rowOf(page, name)).toHaveCount(0);
    await cleanup();
  });

  test("cashier has no access", async ({ page }) => {
    await signIn(page, "cashier");
    for (const path of ["/products", "/products/new"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    expect((await page.request.get("/api/v1/products")).status()).toBe(403);
  });
});
