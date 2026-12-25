import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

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

const UNIT_NO: Record<string, string> = {
  "desktop-1366": "1",
  "desktop-1920": "2",
  "tablet-768": "3",
  "phone-360": "4",
};

test.describe("opening stock (M04.01)", () => {
  test("owner adds opening stock in two lots, sees it on the product and list, reverses one", async ({
    page,
    baseURL,
  }, info) => {
    const project = info.project.name;
    const tag = project.replace(/-/g, "_");
    const headers = { origin: baseURL! };
    await signIn(page, "owner");
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(path, { data, headers });
      expect(res.status(), `${path} ${await res.text()}`).toBe(201);
      return (await res.json()) as { id: string };
    };
    // No project tag in the unit name: the units spec counts rows that carry its tag.
    const unit = await post("/api/v1/units", {
      name: `Ampoule S${UNIT_NO[project]}`,
      shortName: "Amp",
      allowDecimal: false,
    });
    const name = `Stockade ${tag}`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "9",
      sellingPrice: "12",
      alertQuantity: "50",
      packs: [],
      barcodes: [],
    });

    await page.goto(`/products/${product.id}`);
    const stock = page.getByRole("region", { name: "Stock" });
    await expect(stock.getByText("No stock on hand.")).toBeVisible();
    await expect(stock.locator('[data-stock-branch="Main Branch"]')).toHaveText("0 Amp");
    await stock.getByRole("link", { name: "Add opening stock" }).click();
    await expect(page).toHaveURL(new RegExp(`/products/${product.id}/opening-stock$`));
    await expect(page.getByRole("heading", { name: "Add opening stock", level: 1 })).toBeVisible();

    const line = (n: number) => page.getByRole("group", { name: `Line ${n}` });
    // The product's default purchase price is offered as the cost.
    await expect(line(1).getByLabel("Cost per Amp (৳)")).toHaveValue("9.00");
    // Expiry is required unless "No expiry date" is ticked; nothing is saved meanwhile.
    await line(1).getByLabel("Quantity (Amp)").fill("100");
    await page.getByRole("button", { name: "Save opening stock" }).click();
    await expect(page.locator("form").getByRole("alert")).toHaveText(
      "Please fix the highlighted fields.",
    );
    await expect(line(1).getByText("Enter the expiry date, or tick No expiry date")).toBeVisible();
    await expect(line(1).getByRole("textbox", { name: "Expiry date" })).toBeFocused();
    await line(1).getByRole("textbox", { name: "Expiry date" }).fill("31-02-2030");
    await page.getByRole("button", { name: "Save opening stock" }).click();
    await expect(line(1).getByText("That date does not exist")).toBeVisible();
    await noSeriousA11y(page);
    // Month and year as printed on the pack.
    await line(1).getByRole("textbox", { name: "Expiry date" }).fill("06/2030");
    await line(1).getByLabel("Lot no. (optional)").fill("LOT-A");
    await page.getByRole("button", { name: "Add another lot" }).click();
    await line(2).getByLabel("Quantity (Amp)").fill("0");
    await line(2).getByLabel("Cost per Amp (৳)").fill("0");
    await line(2).getByLabel("No expiry date").check();
    await expect(line(2).getByRole("textbox", { name: "Expiry date" })).toBeDisabled();
    // The server refuses quantity 0 and names the field.
    await page.getByRole("button", { name: "Save opening stock" }).click();
    await expect(line(2).getByText("Enter a whole number from 1 to 1000000")).toBeVisible();
    await expect(line(2).getByLabel("Quantity (Amp)")).toBeFocused();
    await line(2).getByLabel("Quantity (Amp)").fill("40");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.01/form-${project}.png`, fullPage: true });
    await page.getByRole("button", { name: "Save opening stock" }).click();

    await expect(page).toHaveURL(new RegExp(`/products/${product.id}\\?saved=opening$`));
    await expect(page.getByRole("status")).toHaveText("Opening stock added.");
    await expect(stock.locator('[data-stock-branch="Main Branch"]')).toHaveText("140 Amp");
    const rows = stock.locator("#stock-table tbody tr");
    await expect(rows).toHaveCount(2);
    // First to expire first; "no expiry" last.
    await expect(rows.nth(0).locator('[data-col="lot"]')).toHaveText("LOT-A");
    await expect(rows.nth(0).locator('[data-col="expiry"]')).toHaveText("30-06-2030");
    await expect(rows.nth(0).locator('[data-col="quantity"]')).toHaveText("100 Amp");
    await expect(rows.nth(0).locator('[data-col="cost"]')).toHaveText("৳9.00");
    await expect(rows.nth(1).locator('[data-col="lot"]')).toHaveText("No lot no.");
    await expect(rows.nth(1).locator('[data-col="expiry"]')).toHaveText("No expiry");
    await expect(rows.nth(1).locator('[data-col="cost"]')).toHaveText("৳0.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.01/product-${project}.png`, fullPage: true });

    // Product list: current stock at the selected branch.
    await page.goto(`/products?q=${encodeURIComponent(name)}`);
    const cell = page.locator('#products-table tbody td[data-col="stock"]');
    await expect(cell).toHaveText("140 Amp");
    await noSeriousA11y(page);
    await noPageOverflow(page);

    // Reverse the free lot.
    await page.goto(`/products/${product.id}`);
    await rows
      .nth(1)
      .getByRole("button", { name: `Reverse 40 Amp of ${name}, lot No lot no.` })
      .click();
    const dialog = page.getByRole("dialog", { name: "Reverse opening stock" });
    await expect(dialog).toContainText(`Remove 40 Amp of ${name}, lot No lot no. from stock?`);
    await noSeriousA11y(page);
    await dialog.getByRole("button", { name: "Reverse" }).click();
    await expect(page.getByRole("status")).toHaveText("Opening stock reversed.");
    await expect(rows).toHaveCount(1);
    await expect(stock.locator('[data-stock-branch="Main Branch"]')).toHaveText("100 Amp");
    // Below the alert quantity of 50? No: 100 is above it, so the list figure is not flagged.
    await page.goto(`/products?q=${encodeURIComponent(name)}`);
    await expect(cell).toHaveText("100 Amp");
    await expect(cell.locator("span")).not.toHaveClass(/text-danger/);
  });

  test("cashier cannot open the opening stock form or the stock API", async ({ page }) => {
    await signIn(page, "cashier");
    await page.goto("/products/00000000-0000-4000-8000-000000000000/opening-stock");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    expect(
      (
        await page.request.get("/api/v1/products/00000000-0000-4000-8000-000000000000/stock")
      ).status(),
    ).toBe(403);
  });
});
