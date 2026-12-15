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
const shot = (name: string, project: string) => `qa-artifacts/M05.05/${name}-${project}.png`;
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};

type Current = { register: { id: string; expectedCash: number } | null };
const current = async (page: Page) =>
  ((await (await page.request.get("/api/v1/registers/current")).json()) as Current).register;
/** A run that failed half way can leave a register open: close it so this run starts clean. */
async function closeRegister(page: Page, origin: string) {
  const register = await current(page);
  if (!register) return;
  const res = await page.request.post(`/api/v1/registers/${register.id}/close`, {
    data: {
      countedCash: (register.expectedCash / 100).toFixed(2),
      cardSlips: "0",
      cheques: "0",
      note: "",
    },
    headers: { origin },
  });
  expect(res.status(), await res.text()).toBe(200);
}
function api(page: Page, origin: string) {
  return async (path: string, data: unknown, key?: string) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin, ...(key ? { "idempotency-key": key } : {}) },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string; invoiceNo: string };
  };
}

test.describe("all sales (M05.05)", () => {
  test("owner lists, filters, searches and exports sales; the register shows payments by method", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const isDesktop = project.startsWith("desktop");
    const origin = baseURL!;
    const post = api(page, origin);
    await signIn(page, "owner");
    await closeRegister(page, origin);

    const unit = await post("/api/v1/units", {
      name: `Jar J${n}`,
      shortName: "Jr",
      allowDecimal: false,
    });
    const product = await post("/api/v1/products", {
      name: `Listvex ${tag}`,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "5",
      sellingPrice: "20",
      alertQuantity: "0",
      packs: [],
      barcodes: [],
    });
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    const main = me.branches.find((b) => b.name === "Main Branch")!;
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "50", unitCost: "5", lotNumber: `LS-${n}`, expiryDate: null }],
      },
      `e2e-list-stock-${n}-${Date.now()}`,
    );
    const buyer = await post("/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName: "Listbuyer",
      lastName: tag,
      mobile: "01712345678",
      creditLimit: "1000",
    });
    const register = await post("/api/v1/registers", { branchId: main.id, openingCash: "500" });
    const sell = (body: unknown, k: string) =>
      post("/api/v1/sales", body, `e2e-list-${k}-${n}-${Date.now()}`);
    // Paid in cash, paid by card, on credit, and part paid.
    const cash = await sell(
      {
        lines: [{ productId: product.id, quantity: "2" }],
        payments: [{ method: "cash", amount: "50" }],
      },
      "cash",
    );
    const card = await sell(
      {
        lines: [{ productId: product.id, quantity: "1" }],
        payments: [{ method: "card", amount: "20" }],
      },
      "card",
    );
    const credit = await sell(
      {
        customerId: buyer.id,
        lines: [{ productId: product.id, quantity: "3" }],
        note: `Listnote ${tag}`,
      },
      "credit",
    );
    const partial = await sell(
      {
        customerId: buyer.id,
        lines: [{ productId: product.id, quantity: "4" }],
        payments: [{ method: "bkash", amount: "30" }],
      },
      "partial",
    );
    const invoices = [cash, card, credit, partial].map((s) => s.invoiceNo);

    // From the menu, the list shows the four sales with their figures.
    await page.goto("/dashboard");
    await openNav(page, "Sell", "All sales", isDesktop);
    await expect(page).toHaveURL(/\/sales$/);
    await expect(page.getByRole("heading", { level: 1, name: "All sales" })).toBeVisible();
    const today = dhakaToday();
    await page.getByLabel("From date").fill(today);
    await page.getByLabel("To date").fill(today);
    await page
      .getByRole("combobox", { name: "User", exact: true })
      .selectOption({ label: "Owner Demo" });
    await page.getByRole("button", { name: "Apply" }).click();
    const row = (invoice: string) => page.locator(`#sales-table tr[data-invoice="${invoice}"]`);
    const cell = (invoice: string, col: string) => row(invoice).locator(`td[data-col="${col}"]`);
    for (const inv of invoices) await expect(row(inv)).toHaveCount(1);
    await expect(cell(cash.invoiceNo, "paymentStatus")).toHaveText("Paid");
    await expect(cell(cash.invoiceNo, "method")).toHaveText("Cash");
    await expect(cell(cash.invoiceNo, "total")).toHaveText("৳40.00");
    await expect(cell(cash.invoiceNo, "paid")).toHaveText("৳40.00");
    await expect(cell(card.invoiceNo, "method")).toHaveText("Card");
    await expect(cell(credit.invoiceNo, "paymentStatus")).toHaveText("Due");
    await expect(cell(credit.invoiceNo, "method")).toHaveText("—");
    await expect(cell(credit.invoiceNo, "due")).toHaveText("৳60.00");
    await expect(cell(credit.invoiceNo, "customer")).toHaveText(`Listbuyer ${tag}`);
    await expect(cell(credit.invoiceNo, "mobile")).toHaveText("01712345678");
    await expect(cell(credit.invoiceNo, "note")).toHaveText(`Listnote ${tag}`);
    await expect(cell(partial.invoiceNo, "paymentStatus")).toHaveText("Partial");
    await expect(cell(partial.invoiceNo, "method")).toHaveText("bKash");
    await expect(cell(partial.invoiceNo, "paid")).toHaveText("৳30.00");
    await expect(cell(partial.invoiceNo, "due")).toHaveText("৳50.00");
    await expect(cell(partial.invoiceNo, "items")).toHaveText("4");
    await expect(cell(partial.invoiceNo, "seller")).toHaveText("Owner Demo");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("01-list", project), fullPage: true });

    // Only what is still owed.
    await page.getByRole("combobox", { name: "Payment Status" }).selectOption({ label: "Due" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(row(credit.invoiceNo)).toHaveCount(1);
    await expect(row(cash.invoiceNo)).toHaveCount(0);
    await expect(row(partial.invoiceNo)).toHaveCount(0);
    await page.getByRole("combobox", { name: "Payment Status" }).selectOption({ label: "All" });
    // One customer.
    await page
      .getByRole("combobox", { name: "Customer", exact: true })
      .selectOption({ label: `Listbuyer ${tag}` });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("#sales-table tbody tr")).toHaveCount(2);
    await expect(page.locator('#sales-grand-total [data-sum="total"]')).toHaveText("৳140.00");
    await expect(page.locator('#sales-grand-total [data-sum="paid"]')).toHaveText("৳30.00");
    await expect(page.locator('#sales-grand-total [data-sum="due"]')).toHaveText("৳110.00");

    // Search by invoice number keeps the other filters.
    await page.getByRole("searchbox", { name: "Search" }).fill(partial.invoiceNo);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.locator("#sales-table tbody tr")).toHaveCount(1);
    await expect(row(partial.invoiceNo)).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`customer=${buyer.id}`));

    // CSV of what is listed.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Export to CSV" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^sales-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await (await download.createReadStream()).toArray();
    const text = Buffer.concat(csv as Buffer[]).toString("utf8");
    expect(text).toContain("Invoice No");
    expect(text).toContain(partial.invoiceNo);
    expect(text).not.toContain(cash.invoiceNo);
    expect(text).toContain("Partial");

    // Row actions: the sale and its receipt.
    await page.getByRole("link", { name: `Receipt ${partial.invoiceNo}` }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/${partial.id}/receipt\\?paper=80mm$`));
    await expect(page.locator('#receipt [data-figure="due"]')).toHaveText("৳50.00");
    await page.goBack();
    await page.getByRole("link", { name: `View ${partial.invoiceNo}` }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/${partial.id}$`));

    // Register Details by payment method.
    await page.goto(`/registers/${register.id}`);
    const method = (m: string) => page.locator(`#register-methods td[data-method="${m}"]`);
    await expect(method("cash")).toHaveText("৳40.00");
    await expect(method("card")).toHaveText("৳20.00");
    await expect(method("bkash")).toHaveText("৳30.00");
    await expect(method("nagad")).toHaveText("৳0.00");
    const fig = (f: string) => page.locator(`#register-totals td[data-figure="${f}"]`);
    await expect(fig("totalSales")).toHaveText("৳200.00");
    await expect(fig("paid")).toHaveText("৳90.00");
    await expect(fig("creditSales")).toHaveText("৳110.00");
    await expect(page.getByText("4 sales in this shift.", { exact: false })).toBeVisible();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("02-register", project), fullPage: true });
    await closeRegister(page, origin);
  });

  test("cashier sees only their own sales; no access, no list", async ({ page, browser }) => {
    await signIn(page, "cashier");
    await page.goto("/sales");
    await expect(page.getByRole("heading", { level: 1, name: "All sales" })).toBeVisible();
    const sellers = await page.locator('#sales-table td[data-col="seller"]').allTextContents();
    expect(sellers.every((s) => s === "Cashier Demo")).toBe(true);
    const ctx = await browser.newContext();
    const other = await ctx.newPage();
    await signIn(other, "noaccess");
    await other.goto("/sales");
    await expect(other.locator("#sales-table")).toHaveCount(0);
    expect((await other.request.get("/api/v1/sales")).status()).toBe(403);
    await ctx.close();
  });
});
