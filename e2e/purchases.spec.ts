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

/** A supplier, two units and a product with a carton of 20, made through the API. */
async function seed(page: Page, baseURL: string, project: string, set: "P" | "Q") {
  const headers = { origin: baseURL };
  const tag = project.replace(/-/g, "_");
  const n = NO[project]!;
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, {
      data,
      headers: {
        ...headers,
        "idempotency-key": `e2e-${tag}-${Date.now()}-${Math.random()}`
          .replace(/[^A-Za-z0-9_-]/g, "")
          .slice(0, 60),
      },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string; referenceNo: string };
  };
  // No project tag in unit or supplier names: other specs count rows that carry their tag.
  const vial = await post("/api/v1/units", {
    name: `Vial ${set}${n}`,
    shortName: "Vl",
    allowDecimal: false,
  });
  const carton = await post("/api/v1/units", {
    name: `Carton ${set}${n}`,
    shortName: "Ctn",
    allowDecimal: false,
  });
  const supplierName = `Medisup ${set}${n}`;
  const supplier = await post("/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: supplierName,
    mobile: "01811223344",
    payTermValue: "30",
    payTermUnit: "days",
  });
  const name = `${set === "P" ? "Purchon" : "Ordex"} ${tag}`;
  const barcode = `${set}B-${tag}`;
  const product = await post("/api/v1/products", {
    name,
    barcodeType: "c128",
    unitId: vial.id,
    purchasePrice: "9",
    sellingPrice: "12",
    packs: [{ unitId: carton.id, quantity: "20" }],
    barcodes: [barcode],
  });
  const branches = (await (await page.request.get("/api/v1/me")).json()) as {
    branches: { id: string; name: string }[];
  };
  const main = branches.branches.find((b) => b.name === "Main Branch")!;
  const order = (over: Record<string, unknown> = {}) =>
    post("/api/v1/purchases", {
      branchId: main.id,
      supplierId: supplier.id,
      referenceNo: "",
      purchaseDate: isoToday(),
      status: "ordered",
      payTermValue: "",
      payTermUnit: "",
      discount: { type: "none", value: "" },
      note: "",
      lines: [
        {
          productId: product.id,
          unitId: vial.id,
          quantity: "10",
          unitCost: "9",
          lotNumber: "ORD-1",
          expiryDate: "2031-03-31",
        },
      ],
      ...over,
    });
  return { tag, name, barcode, supplierName, product, vial, carton, order, n };
}

test.describe("purchases (M04.02)", () => {
  test("owner adds a purchase by search and scan, receives it, and the stock arrives", async ({
    page,
    baseURL,
  }, info) => {
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await seed(page, baseURL!, project, "P");

    await openNav(page, "Purchases", "Add Purchase", isDesktop);
    await expect(page).toHaveURL(/\/purchases\/new$/);
    await expect(page.getByRole("heading", { name: "Add purchase", level: 1 })).toBeVisible();
    await expect(page.getByLabel("Purchase date")).toHaveValue(dhakaToday());
    await expect(page.getByLabel("Purchase status")).toHaveValue("received");
    await expect(page.getByLabel("Business location").locator("option:checked")).toHaveText(
      "Main Branch",
    );
    const save = page.getByRole("button", { name: "Save purchase" });
    const searchBox = page.getByRole("searchbox", {
      name: "Search products by name or SKU, or scan a barcode",
    });

    // Nothing to save yet: the form says what is missing and nothing is posted.
    await save.click();
    await expect(page.locator("main").getByRole("alert")).toHaveText(
      "Please fix the highlighted fields.",
    );
    await expect(page.getByText("Add at least one product")).toBeVisible();
    await expect(searchBox).toBeFocused();

    // By name: results appear while typing; choosing one adds a line at the default cost.
    await searchBox.fill(`purchon ${s.tag}`);
    await page.getByRole("button", { name: `Add ${s.name}` }).click();
    const line = (n: number) => page.getByRole("group", { name: `Line ${n}: ${s.name}` });
    await expect(line(1).getByLabel("Cost per Vl (৳)")).toHaveValue("9.00");
    await expect(page.getByText("Add at least one product")).toHaveCount(0);
    // By scan: the code and Enter add the product at once, as a second line.
    await searchBox.fill(s.barcode);
    await searchBox.press("Enter");
    await expect(line(2)).toBeVisible();
    await expect(searchBox).toHaveValue("");
    await expect(page).toHaveURL(/\/purchases\/new$/);

    // Line 1 in cartons of 20: the offered cost follows the unit.
    await line(1)
      .getByLabel("Unit")
      .selectOption({ label: `Carton P${s.n} (20 Vl)` });
    await expect(line(1).getByLabel("Cost per Ctn (৳)")).toHaveValue("180.00");
    await line(1).getByLabel("Quantity").fill("3");
    await expect(line(1).getByText("= 60 Vl in stock")).toBeVisible();
    await expect(line(1).locator("[data-line-total]")).toHaveText("৳540.00");
    await line(1).getByLabel("Lot no. (optional)").fill("LOT-P");
    // Line 2: free goods.
    await line(2).getByLabel("Quantity").fill("5");
    await line(2).getByLabel("Cost per Vl (৳)").fill("0");
    await line(2).getByLabel("No expiry date").check();

    // The supplier's usual pay term is offered.
    await page.getByLabel("Supplier").selectOption({ label: s.supplierName });
    await expect(page.getByLabel("Pay term (optional)")).toHaveValue("30");
    await expect(page.getByLabel("Pay term unit")).toHaveValue("days");
    await page.getByLabel("Discount type").selectOption("percent");
    await page.getByLabel("Discount amount").fill("10");
    const totals = page.locator("dl[aria-live]");
    await expect(totals.locator('[data-total="subtotal"]')).toHaveText("৳540.00");
    await expect(totals.locator('[data-total="discount"]')).toHaveText("৳54.00");
    await expect(totals.locator('[data-total="total"]')).toHaveText("৳486.00");

    // Received needs an expiry date (or "No expiry date") on every line.
    await save.click();
    await expect(line(1).getByText("Enter the expiry date, or tick No expiry date")).toBeVisible();
    await expect(line(1).getByRole("textbox", { name: "Expiry date" })).toBeFocused();
    await noSeriousA11y(page);
    await line(1).getByRole("textbox", { name: "Expiry date" }).fill("06/2030");
    // The server names a field the browser let through.
    await page.getByLabel("Discount amount").fill("100.5");
    await save.click();
    await expect(
      page.getByText("Enter a percentage from 0 to 100, at most 2 decimals"),
    ).toBeVisible();
    await expect(page.getByLabel("Discount amount")).toBeFocused();
    await page.getByLabel("Discount amount").fill("10");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.02/form-${project}.png`, fullPage: true });
    await save.click();

    await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\?saved=createdReceived$/);
    await expect(page.getByRole("status")).toHaveText(
      "Purchase saved and received. The stock is now available.",
    );
    const reference = (await page.getByRole("heading", { level: 1 }).innerText())
      .replace("Purchase details:", "")
      .trim();
    expect(reference).toMatch(/^PO\d{4}\/\d{4,}$/);
    const details = page.locator("dl").first();
    await expect(details).toContainText(s.supplierName);
    await expect(details).toContainText("Main Branch");
    await expect(details).toContainText(dhakaToday());
    await expect(details).toContainText("Received");
    await expect(details).toContainText("30 Days");
    await expect(details).toContainText("Owner Demo");
    const rows = page.locator("#purchase-lines-table tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('[data-col="quantity"]')).toContainText("3 Ctn");
    await expect(rows.nth(0).locator('[data-col="quantity"]')).toContainText("= 60 Vl in stock");
    await expect(rows.nth(0).locator('[data-col="lineTotal"]')).toHaveText("৳540.00");
    await expect(rows.nth(0).locator('[data-col="product"]')).toContainText("LOT-P");
    await expect(rows.nth(0).locator('[data-col="product"]')).toContainText("30-06-2030");
    await expect(rows.nth(1).locator('[data-col="lineTotal"]')).toHaveText("৳0.00");
    const viewTotals = page.locator("#purchase-totals");
    await expect(viewTotals).toContainText("Discount (10 %)");
    await expect(viewTotals.locator('[data-total="discount"]')).toHaveText("৳54.00");
    await expect(viewTotals.locator('[data-total="total"]')).toHaveText("৳486.00");
    // Received: nothing left to change.
    await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Receive" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.02/view-${project}.png`, fullPage: true });
    // Printed, it is the purchase invoice: business name on top, no buttons.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText("Nirvana Demo Pharmacy").first()).toBeVisible();
    await expect(page.getByText("Purchase invoice")).toBeVisible();
    await expect(page.getByText("Powered by Quantovest").last()).toBeVisible();
    await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
    await expect(rows.nth(0).locator('[data-col="lot"]')).toBeVisible();
    await page.emulateMedia({ media: "screen" });
    // Opening the edit address of a received purchase shows it; there is no form.
    await page.goto(page.url().replace(/\?.*$/, "/edit"));
    await expect(page.getByRole("button", { name: "Save purchase" })).toHaveCount(0);
    await expect(page.locator("#purchase-totals")).toBeVisible();

    // The stock arrived: 60 at ৳8.10 (after the 10 % discount) and 5 free.
    await page.goto(`/products/${s.product.id}`);
    const stock = page.getByRole("region", { name: "Stock" });
    await expect(stock.locator('[data-stock-branch="Main Branch"]')).toHaveText("65 Vl");
    const batches = stock.locator("#stock-table tbody tr");
    await expect(batches).toHaveCount(2);
    await expect(batches.nth(0).locator('[data-col="lot"]')).toContainText("LOT-P");
    await expect(batches.nth(0).locator('[data-col="quantity"]')).toContainText("60 Vl");
    await expect(batches.nth(0).locator('[data-col="cost"]')).toHaveText("৳8.10");
    await expect(batches.nth(1).locator('[data-col="cost"]')).toHaveText("৳0.00");
    await expect(stock.getByRole("button", { name: /^Reverse/ })).toHaveCount(0);

    // The list: found by reference, Received, no Edit or Delete.
    await openNav(page, "Purchases", "List Purchases", isDesktop);
    await expect(page).toHaveURL(/\/purchases$/);
    await page.getByRole("searchbox", { name: "Search" }).fill(reference);
    await page.getByRole("button", { name: "Search" }).click();
    const listRows = page.locator("#purchases-table tbody tr");
    await expect(listRows).toHaveCount(1);
    await expect(listRows.locator('[data-col="date"]')).toHaveText(dhakaToday());
    await expect(listRows.locator('[data-col="supplier"]')).toHaveText(s.supplierName);
    await expect(listRows.locator('[data-col="status"]')).toHaveText("Received");
    await expect(listRows.locator('[data-col="total"]')).toHaveText("৳486.00");
    await expect(listRows.getByRole("link", { name: `View ${reference}` })).toBeVisible();
    await expect(listRows.getByRole("link", { name: /^Edit/ })).toHaveCount(0);
    await expect(listRows.getByRole("button", { name: /^Delete/ })).toHaveCount(0);
    await expect(page.locator("#purchases-grand-total")).toContainText("৳486.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.02/list-${project}.png`, fullPage: true });
  });

  test("an Ordered purchase is edited, received with one press, or deleted", async ({
    page,
    baseURL,
  }, info) => {
    const project = info.project.name;
    await signIn(page, "owner");
    const s = await seed(page, baseURL!, project, "Q");
    const a = await s.order();
    const b = await s.order({ referenceNo: `DEL-${s.tag}` });

    // Ordered: no stock yet, and the list offers Edit and Delete.
    await page.goto(`/purchases?status=ordered&q=${encodeURIComponent(a.referenceNo)}`);
    const row = page.locator("#purchases-table tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-col="status"]')).toHaveText("Ordered");
    await row.getByRole("link", { name: `Edit ${a.referenceNo}` }).click();
    await expect(page).toHaveURL(new RegExp(`/purchases/${a.id}/edit$`));
    await expect(
      page.getByRole("heading", { name: `Edit purchase: ${a.referenceNo}`, level: 1 }),
    ).toBeVisible();
    const line = page.getByRole("group", { name: `Line 1: ${s.name}` });
    await expect(line.getByLabel("Quantity")).toHaveValue("10");
    await expect(line.getByRole("textbox", { name: "Expiry date" })).toHaveValue("31-03-2031");
    await expect(page.getByLabel("Reference no. (optional)")).toHaveValue(a.referenceNo);
    await expect(page.getByLabel("Purchase status")).toHaveValue("ordered");
    await line.getByLabel("Quantity").fill("12");
    await page.getByLabel("Discount type").selectOption("fixed");
    await page.getByLabel("Discount amount").fill("8");
    await expect(page.locator('dl[aria-live] [data-total="total"]')).toHaveText("৳100.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page).toHaveURL(new RegExp(`/purchases/${a.id}\\?saved=updated$`));
    await expect(page.getByRole("status")).toHaveText("Purchase changes saved.");
    await expect(page.locator('#purchase-totals [data-total="total"]')).toHaveText("৳100.00");
    await expect(page.locator("dl").first()).toContainText("Ordered");

    // Receive: a confirmation first, because it cannot be undone.
    await page.getByRole("button", { name: "Receive" }).click();
    const dialog = page.getByRole("dialog", { name: "Receive purchase" });
    await expect(dialog).toContainText(`Receive purchase ${a.referenceNo}?`);
    await noSeriousA11y(page);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("dl").first()).toContainText("Ordered");
    await page.getByRole("button", { name: "Receive" }).click();
    await dialog.getByRole("button", { name: "Receive" }).click();
    await expect(page).toHaveURL(new RegExp(`/purchases/${a.id}\\?saved=received$`));
    await expect(page.getByRole("status")).toHaveText(
      "Purchase received. The stock is now available.",
    );
    await expect(page.locator("dl").first()).toContainText("Received");
    await expect(page.getByRole("button", { name: "Receive" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);

    // Delete the other one from its page.
    await page.goto(`/purchases/${b.id}`);
    await page.getByRole("button", { name: `Delete DEL-${s.tag}` }).click();
    const del = page.getByRole("dialog", { name: "Delete" });
    await expect(del).toContainText("It has not been received, so no stock changes.");
    await del.getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/purchases\?deleted=1$/);
    await expect(page.getByRole("status")).toHaveText("Purchase deleted.");
    await page.goto(`/purchases?q=DEL-${s.tag}`);
    await expect(page.getByText("No matching records")).toBeVisible();

    // Filters: by supplier, status and dates; a date that does not exist is pointed out.
    await page.goto("/purchases");
    const filters = page.getByRole("region", { name: "Filters" });
    await filters.getByLabel("Supplier").selectOption({ label: s.supplierName });
    await filters.getByLabel("Purchase Status").selectOption("received");
    await filters.getByLabel("From date").fill(dhakaToday());
    await filters.getByLabel("To date").fill(dhakaToday());
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/status=received/);
    await expect(page.locator('#purchases-table tbody [data-col="status"]').first()).toHaveText(
      "Received",
    );
    await expect(page.locator("#purchases-table tbody tr", { hasText: a.referenceNo })).toHaveCount(
      1,
    );
    await expect(filters.getByLabel("From date")).toHaveValue(dhakaToday());
    await filters.getByLabel("From date").fill("31-02-2026");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("main").getByRole("alert")).toHaveText(
      "Check the dates: use DD-MM-YYYY. The filters were not applied.",
    );
    await noSeriousA11y(page);
    await noPageOverflow(page);
    const csv = await page.request.get(
      `/api/v1/purchases/export?q=${encodeURIComponent(a.referenceNo)}`,
    );
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain(
      `${a.referenceNo},Main Branch,${s.supplierName},Received,108.00,8.00,100.00`,
    );
  });

  test("cashier has no purchases: not in the menu, not by address, not by API", async ({
    page,
  }, info) => {
    await signIn(page, "cashier");
    if (!info.project.name.startsWith("desktop")) {
      await page.getByRole("button", { name: "Open menu" }).click();
    }
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("button", { name: "Contacts" })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Purchases" })).toHaveCount(0);
    for (const path of [
      "/purchases",
      "/purchases/new",
      "/purchases/00000000-0000-4000-8000-000000000000",
    ]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    expect((await page.request.get("/api/v1/purchases")).status()).toBe(403);
    expect((await page.request.get("/api/v1/purchases/products?q=a")).status()).toBe(403);
    expect((await page.request.get("/api/v1/purchases/export")).status()).toBe(403);
  });
});
