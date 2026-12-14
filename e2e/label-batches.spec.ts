import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { dhakaToday, openNav, signIn } from "./helpers";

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

const NO: Record<string, string> = {
  "desktop-1366": "1",
  "desktop-1920": "2",
  "tablet-768": "3",
  "phone-360": "4",
};
const isoToday = () => dhakaToday().split("-").reverse().join("-");
const shot = (name: string, project: string) => `qa-artifacts/M04.06/${name}-${project}.png`;
const MM_PX = 96 / 25.4;

test.describe("expiry date and lot on labels (M04.06)", () => {
  test("owner prints labels per batch, and for a received purchase", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    const tag = project.replace(/-/g, "_");
    const n = NO[project]!;
    await signIn(page, "owner");
    const post = async (path: string, data: unknown, key?: string) => {
      const res = await page.request.post(path, {
        data,
        headers: { origin: baseURL!, ...(key ? { "idempotency-key": key } : {}) },
      });
      expect(res.status(), `${path} ${await res.text()}`).toBe(201);
      return (await res.json()) as { id: string };
    };
    // No project tag in unit or supplier names: other specs count rows that carry their tag.
    const unit = await post("/api/v1/units", {
      name: `Blister B${n}`,
      shortName: "Bli",
      allowDecimal: false,
    });
    const product = (name: string) =>
      post("/api/v1/products", {
        name,
        barcodeType: "c128",
        unitId: unit.id,
        purchasePrice: "9",
        sellingPrice: "12",
        packs: [],
        barcodes: [],
      });
    const held = `Batchon ${tag}`;
    const bare = `Nobatch ${tag}`;
    const heldProduct = await product(held);
    const bareProduct = await product(bare);
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    const main = me.branches.find((b) => b.name === "Main Branch")!;
    // Far-off dates: the dashboard's expiry alert, which another spec counts, stays as it is.
    await post(
      `/api/v1/products/${heldProduct.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [
          { quantity: "8", unitCost: "2.50", lotNumber: `LB-${n}A`, expiryDate: "2029-03-31" },
          { quantity: "6", unitCost: "2.50", lotNumber: `LB-${n}B`, expiryDate: "2029-06-30" },
        ],
      },
      `e2e-label-batch-${n}-${Date.now()}`,
    );
    const stock = (await (
      await page.request.get(`/api/v1/products/${heldProduct.id}/stock`)
    ).json()) as { batches: { id: string; lotNumber: string }[] };
    const batchA = stock.batches.find((b) => b.lotNumber === `LB-${n}A`)!.id;
    const batchB = stock.batches.find((b) => b.lotNumber === `LB-${n}B`)!.id;
    const textA = `LOT LB-${n}A · EXP 31-03-2029`;
    const textB = `LOT LB-${n}B · EXP 30-06-2029`;

    await openNav(page, "Products", "Print Labels", isDesktop);
    const box = page.getByRole("searchbox", { name: "Product name, SKU or scanned barcode" });
    const results = page.getByRole("list", { name: "Search results" });
    await box.fill(`batchon ${tag}`);
    await results.getByRole("button", { name: `Add ${held}` }).click();
    // The product's batches in stock, first to expire first.
    const pick = page.getByLabel(`Batch for ${held}`);
    await expect(pick).toHaveCount(1);
    await expect(pick.locator("option")).toHaveText([
      "No expiry date or lot",
      `${textA} · 8 Bli left`,
      `${textB} · 6 Bli left`,
    ]);
    await expect(pick).toHaveValue("");
    await box.fill(`nobatch ${tag}`);
    await results.getByRole("button", { name: `Add ${bare}` }).click();
    await expect(page.locator("#labels-table tbody tr")).toHaveCount(2);
    // Nothing in stock: nothing to choose.
    await expect(page.getByLabel(`Batch for ${bare}`)).toHaveCount(0);

    await pick.selectOption(batchA);
    await page.getByRole("button", { name: `Add another batch of ${held}` }).click();
    // The new row sits under the first and takes the batch that is still free.
    const rows = page.locator("#labels-table tbody tr");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText(held);
    await expect(pick).toHaveCount(2);
    await expect(pick.nth(1)).toHaveValue(batchB);
    await expect(pick.nth(1).locator(`option[value="${batchA}"]`)).toBeDisabled();
    await expect(pick.nth(0).locator(`option[value="${batchB}"]`)).toBeDisabled();
    await expect(page.getByRole("button", { name: `Add another batch of ${held}` })).toHaveCount(0);
    await page.getByLabel(`Number of labels for ${held}, ${textA}`).fill("2");
    await expect(page.getByLabel(`Number of labels for ${held}, ${textB}`)).toHaveValue("1");
    await expect(page.getByText("4 labels", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Expiry date of the chosen batch")).toBeChecked();
    await expect(page.getByLabel("Lot number of the chosen batch")).not.toBeChecked();
    await page.getByLabel("Lot number of the chosen batch").check();
    await page.getByLabel("Business name").check();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    // The rows fit their card: no sideways scrolling to reach the number or the batch.
    expect(
      await page.locator("#labels-table").evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
    await page.screenshot({ path: shot("picker", project), fullPage: true });

    await page.getByRole("button", { name: "Preview" }).click();
    await expect(page).toHaveURL(/\/products\/labels\/preview\?/);
    expect(decodeURIComponent(page.url())).toContain(
      `items=${heldProduct.id}:2:${batchA},${heldProduct.id}:1:${batchB},${bareProduct.id}:1`,
    );
    const labels = page.locator("[data-label]");
    await expect(labels).toHaveCount(4);
    const batchLine = (i: number) => labels.nth(i).locator('[data-part="batch"]');
    await expect(batchLine(0)).toHaveText(`EXP 31-03-2029 · LOT LB-${n}A`);
    await expect(batchLine(1)).toHaveText(`EXP 31-03-2029 · LOT LB-${n}A`);
    await expect(batchLine(2)).toHaveText(`EXP 30-06-2029 · LOT LB-${n}B`);
    await expect(batchLine(3)).toHaveCount(0);
    await expect(labels.nth(3).locator('[data-part="name"]')).toHaveText(bare);
    // With every line switched on the bars keep 5 mm and nothing spills over the sticker.
    const fits = () =>
      labels.first().evaluate((el) => {
        const bars = el.querySelector("svg")!.getBoundingClientRect();
        const price = el.querySelector('[data-part="price"]')!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return { bars: bars.height, spill: price.bottom - box.bottom };
      });
    let fit = await fits();
    expect(fit.bars).toBeGreaterThanOrEqual(5 * MM_PX - 0.5);
    expect(fit.spill).toBeLessThanOrEqual(0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("preview", project), fullPage: true });

    // Back in the picker the rows and their batches are kept.
    await page.getByRole("link", { name: "Change labels" }).click();
    await expect(page).toHaveURL(/\/products\/labels\?items=/);
    await expect(rows).toHaveCount(3);
    await expect(pick.nth(0)).toHaveValue(batchA);
    await expect(pick.nth(1)).toHaveValue(batchB);
    await expect(page.getByLabel(`Number of labels for ${held}, ${textA}`)).toHaveValue("2");
    await expect(page.getByLabel("Lot number of the chosen batch")).toBeChecked();
    // Without the expiry date, on the smallest sheet sticker.
    await page.getByLabel("Expiry date of the chosen batch").uncheck();
    await page.getByLabel("Sticker size").selectOption("a4-65");
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(batchLine(0)).toHaveText(`LOT LB-${n}A`);
    await expect(batchLine(2)).toHaveText(`LOT LB-${n}B`);
    fit = await fits();
    expect(fit.bars).toBeGreaterThanOrEqual(5 * MM_PX - 0.5);
    expect(fit.spill).toBeLessThanOrEqual(0);

    // A row without a batch prints no extra line even when both are switched on.
    await page.goto(
      `/products/labels/preview?items=${heldProduct.id}:1&show=name,price,sku,expiry,lot`,
    );
    await expect(labels).toHaveCount(1);
    await expect(page.locator('[data-part="batch"]')).toHaveCount(0);
    // A link written before batches existed still works.
    await page.goto(`/products/labels/preview?items=${heldProduct.id}:2,${bareProduct.id}:1`);
    await expect(labels).toHaveCount(3);
    // Another product's batch is ignored, and the page says so.
    await page.goto(`/products/labels/preview?items=${bareProduct.id}:1:${batchA}`);
    await expect(labels).toHaveCount(1);
    await expect(page.locator('[data-part="batch"]')).toHaveCount(0);
    await expect(
      page.getByText("A batch named in this request was not found for its product."),
    ).toBeVisible();
    await page.getByRole("link", { name: "Change labels" }).click();
    await expect(page).toHaveURL(new RegExp(`items=${bareProduct.id}(:|%3A)1$`));

    // From a received purchase: one row per line with its batch and the units received.
    const supplier = await post("/api/v1/contacts", {
      type: "supplier",
      kind: "business",
      businessName: `Labsup B${n}`,
      mobile: "01811223377",
    });
    const purchase = await post(
      "/api/v1/purchases",
      {
        branchId: main.id,
        supplierId: supplier.id,
        referenceNo: "",
        purchaseDate: isoToday(),
        status: "received",
        payTermValue: "",
        payTermUnit: "",
        discount: { type: "none", value: "" },
        note: "",
        lines: [
          {
            productId: heldProduct.id,
            unitId: unit.id,
            quantity: "5",
            unitCost: "9.00",
            lotNumber: `PL-${n}`,
            expiryDate: "2029-09-30",
          },
          {
            productId: bareProduct.id,
            unitId: unit.id,
            quantity: "3",
            unitCost: "9.00",
            lotNumber: "",
            noExpiry: true,
          },
        ],
      },
      `e2e-label-purchase-${n}-${Date.now()}`,
    );
    await page.goto(`/purchases/${purchase.id}`);
    await page.getByRole("link", { name: "Print labels" }).click();
    await expect(page).toHaveURL(/\/products\/labels\?items=/);
    await expect(rows).toHaveCount(2);
    await expect(
      page.getByLabel(`Number of labels for ${held}, LOT PL-${n} · EXP 30-09-2029`),
    ).toHaveValue("5");
    await expect(page.getByLabel(`Number of labels for ${bare}, No lot · No expiry`)).toHaveValue(
      "3",
    );
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("from-purchase", project), fullPage: true });
    await page.getByRole("button", { name: "Preview" }).click();
    await expect(labels).toHaveCount(8);
    await expect(page.locator('[data-part="batch"]')).toHaveCount(5);
    await expect(batchLine(0)).toHaveText("EXP 30-09-2029");
    await noPageOverflow(page);

    // Nothing is received on an ordered purchase, so there is nothing to label.
    const ordered = await post(
      "/api/v1/purchases",
      {
        branchId: main.id,
        supplierId: supplier.id,
        referenceNo: "",
        purchaseDate: isoToday(),
        status: "ordered",
        payTermValue: "",
        payTermUnit: "",
        discount: { type: "none", value: "" },
        note: "",
        lines: [{ productId: heldProduct.id, unitId: unit.id, quantity: "2", unitCost: "9.00" }],
      },
      `e2e-label-ordered-${n}-${Date.now()}`,
    );
    await page.goto(`/purchases/${ordered.id}`);
    await expect(page.getByRole("button", { name: "Print" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Print labels" })).toHaveCount(0);
  });

  test("a cashier cannot open a label link", async ({ page }) => {
    await signIn(page, "cashier");
    await page.goto("/products/labels?items=x");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
  });
});
