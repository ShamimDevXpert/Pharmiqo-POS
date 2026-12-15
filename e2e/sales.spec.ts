import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";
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
const shot = (name: string, project: string) => `qa-artifacts/M05.02/${name}-${project}.png`;
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};
/** Asia/Dhaka date `offset` days from today (UTC+6, no DST), computed apart from the app code. */
function dhaka(offset: number) {
  const d = new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return { iso: `${d.getUTCFullYear()}-${mm}-${dd}`, shown: `${dd}-${mm}-${d.getUTCFullYear()}` };
}
async function signedIn(browser: Browser, username: string) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Username or e-mail").fill(username);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return { context, page };
}

type Current = { register: { id: string; expectedCash: number } | null };
const current = async (page: Page) =>
  ((await (await page.request.get("/api/v1/registers/current")).json()) as Current).register;
/** A run that failed half way can leave a register open: close it so this run starts clean. */
async function closeRegister(page: Page, origin: string, note: string) {
  const register = await current(page);
  if (!register) return;
  const res = await page.request.post(`/api/v1/registers/${register.id}/close`, {
    data: {
      countedCash: (register.expectedCash / 100).toFixed(2),
      cardSlips: "0",
      cheques: "0",
      note,
    },
    headers: { origin },
  });
  expect(res.status(), await res.text()).toBe(200);
}

test.describe("posting a sale (M05.02)", () => {
  test("the owner's fixture 1 sale: lots, discount, change and the drawer", async ({
    page,
    baseURL,
    browser,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    await signIn(page, "owner");
    await closeRegister(page, origin, "left open by an earlier run");
    const post = async (path: string, data: unknown, key?: string, status = 201) => {
      const res = await page.request.post(path, {
        data,
        headers: { origin, ...(key ? { "idempotency-key": key } : {}) },
      });
      expect(res.status(), `${path} ${await res.text()}`).toBe(status);
      return (await res.json()) as { id: string };
    };

    // Fixture 1: lot A 20 (30 days), lot B 30 (90 days), lot X 8 expired, ৳10 each.
    const unit = await post("/api/v1/units", {
      name: `Sachet S${n}`,
      shortName: "Sac",
      allowDecimal: false,
    });
    const name = `Salvex ${tag}`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "6",
      sellingPrice: "10",
      alertQuantity: "0",
      packs: [],
      barcodes: [],
    });
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    const main = me.branches.find((b) => b.name === "Main Branch")!;
    const lot = (letter: string) => `SL-${n}${letter}`;
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [
          { quantity: "20", unitCost: "6", lotNumber: lot("A"), expiryDate: dhaka(30).iso },
          { quantity: "30", unitCost: "6", lotNumber: lot("B"), expiryDate: dhaka(90).iso },
          { quantity: "8", unitCost: "6", lotNumber: lot("X"), expiryDate: dhaka(-1).iso },
        ],
      },
      `e2e-sale-stock-${n}-${Date.now()}`,
    );
    await post("/api/v1/registers", { branchId: main.id, openingCash: "1000" });

    // More than the 50 that are not expired is refused, and says why.
    const key = `e2e-sale-${n}-${Date.now()}`;
    const refused = await page.request.post("/api/v1/sales", {
      data: {
        lines: [{ productId: product.id, quantity: "51" }],
        payments: [{ method: "cash", amount: "510" }],
      },
      headers: { origin, "idempotency-key": `${key}-refused` },
    });
    expect(refused.status()).toBe(409);
    expect(await refused.text()).toContain(
      `Only 50 Sachet S${n} of ${name} can be sold (8 more are expired)`,
    );

    const body = {
      lines: [
        { productId: product.id, quantity: "25", discount: { type: "percent", value: "10" } },
      ],
      payments: [{ method: "cash", amount: "300" }],
    };
    const sale = await post("/api/v1/sales", body, key);
    // A double click or a retry with the same key is the same sale, not a second one.
    expect((await post("/api/v1/sales", body, key, 200)).id).toBe(sale.id);

    await page.goto(`/sales/${sale.id}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/Sale INV\d{4}\/\d{4}/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Paid");
    const total = (figure: string) => page.locator(`#sale-totals [data-figure="${figure}"]`);
    await expect(total("gross")).toHaveText("৳250.00");
    await expect(total("lineDiscounts")).toHaveText("- ৳25.00");
    await expect(total("total")).toHaveText("৳225.00");
    await expect(total("paid")).toHaveText("৳225.00");
    await expect(total("due")).toHaveText("৳0.00");
    await expect(total("cashTendered")).toHaveText("৳300.00");
    await expect(total("change")).toHaveText("৳75.00");
    const row = page.locator("#sale-lines tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(name);
    await expect(row).toContainText(`25 Sachet S${n}`);
    await expect(row).toContainText("৳25.00 (10%)");
    // First to expire first: all 20 of lot A, then 5 of lot B; the expired lot is not touched.
    await expect(row).toContainText(`20 from ${lot("A")}, exp. ${dhaka(30).shown}`);
    await expect(row).toContainText(`5 from ${lot("B")}, exp. ${dhaka(90).shown}`);
    await expect(row).not.toContainText(lot("X"));
    await expect(page.locator("#sale-payments tbody tr")).toContainText(["Cash"]);
    await expect(page.locator("#sale-payments tbody tr")).toContainText(["৳225.00"]);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("01-sale", project), fullPage: true });

    // The drawer: opening 1,000 + 225 kept from the sale.
    await page.getByRole("link", { name: "Open the register" }).click();
    await expect(page).toHaveURL(/\/registers\/[0-9a-f-]{36}$/);
    const cash = (figure: string) => page.locator(`#register-cash [data-figure="${figure}"]`);
    await expect(cash("opening")).toHaveText("৳1,000.00");
    await expect(cash("cashSales")).toHaveText("৳225.00");
    await expect(cash("expected")).toHaveText("৳1,225.00");
    const sales = page.getByRole("region", { name: "Sales in this shift" });
    await expect(sales.locator("tbody tr")).toHaveCount(1);
    await expect(sales.locator("tbody tr")).toContainText("Walk-in Customer");
    await expect(sales.locator("tbody tr")).toContainText("৳225.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("02-register", project), fullPage: true });
    await sales.getByRole("link", { name: /^INV/ }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/${sale.id}$`));

    // Stock after the sale: A 0, B 25, X 8.
    const stock = (await (
      await page.request.get(`/api/v1/products/${product.id}/stock`)
    ).json()) as { batches: { lotNumber: string; quantity: number }[] };
    expect(Object.fromEntries(stock.batches.map((b) => [b.lotNumber, b.quantity]))).toMatchObject({
      [lot("B")]: 25,
      [lot("X")]: 8,
    });
    expect(stock.batches.find((b) => b.lotNumber === lot("A"))?.quantity ?? 0).toBe(0);

    // Another cashier does not see this sale; a user without access to sales sees no page.
    const other = await signedIn(browser, "cashier");
    await other.page.goto(`/sales/${sale.id}`);
    await expect(other.page.getByRole("heading", { name: "Sale not found" })).toBeVisible();
    expect((await other.page.request.get(`/api/v1/sales/${sale.id}`)).status()).toBe(404);
    await other.context.close();
    const none = await signedIn(browser, "noaccess");
    await none.page.goto(`/sales/${sale.id}`);
    await expect(none.page.getByText(name)).toHaveCount(0);
    await expect(none.page.locator("#sale-totals")).toHaveCount(0);
    expect((await none.page.request.get(`/api/v1/sales/${sale.id}`)).status()).toBe(403);
    await none.context.close();

    await page.goto("/sales/not-an-id");
    await expect(page.getByRole("heading", { name: "Sale not found" })).toBeVisible();

    await closeRegister(page, origin, "");
    await page.goto(`/sales/${sale.id}`);
    await page.getByRole("link", { name: "Open the register" }).click();
    await expect(cash("counted")).toHaveText("৳1,225.00");
    await expect(cash("difference")).toHaveText("Exact");
  });
});
