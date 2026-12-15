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
const shot = (name: string, project: string) => `qa-artifacts/M06.01/${name}-${project}.png`;
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};

type Current = { register: { id: string; expectedCash: number } | null };
const current = async (page: Page) =>
  ((await (await page.request.get("/api/v1/registers/current")).json()) as Current).register;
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
  return async <T = { id: string }>(path: string, data: unknown, key?: string) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin, ...(key ? { "idempotency-key": key } : {}) },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as T;
  };
}
const dhakaDay = (offset: number) =>
  new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe("sell return (M06.01)", () => {
  test("owner: takes 5 of lot B back from fixture 1, pays back ৳45 from the drawer and holds the goods", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    const post = api(page, origin);
    await signIn(page, "owner");
    await closeRegister(page, origin);

    const unit = await post("/api/v1/units", {
      name: `Retpack R${n}`,
      shortName: "Rp",
      allowDecimal: false,
    });
    const product = `Returnable ${tag}`;
    const p = await post("/api/v1/products", {
      name: product,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "5",
      sellingPrice: "10",
      alertQuantity: "0",
      packs: [],
      barcodes: [],
    });
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    const main = me.branches.find((b) => b.name === "Main Branch")!;
    const lotA = `RA-${n}`;
    const lotB = `RB-${n}`;
    await post(
      `/api/v1/products/${p.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [
          { quantity: "20", unitCost: "5", lotNumber: lotA, expiryDate: dhakaDay(30) },
          { quantity: "30", unitCost: "5", lotNumber: lotB, expiryDate: dhakaDay(90) },
        ],
      },
      `e2e-sr-stock-${n}-${Date.now()}`,
    );
    await post("/api/v1/registers", { branchId: main.id, openingCash: "1000" });

    // Fixture 1: 25 at ৳10 less 10% = ৳225, paid ৳300 cash (change ৳75).
    const sale = await post<{ id: string; invoiceNo: string }>(
      "/api/v1/sales",
      {
        lines: [{ productId: p.id, quantity: "25", discount: { type: "percent", value: "10" } }],
        payments: [{ method: "cash", amount: "300" }],
      },
      `e2e-sr-sale-${n}-${Date.now()}`,
    );
    const before = (await current(page))!.expectedCash;
    expect(before).toBe(100_000 + 22_500);

    // The sale view offers the return; All sales does too.
    await page.goto(`/sales?q=${encodeURIComponent(sale.invoiceNo)}`);
    await expect(page.getByRole("link", { name: `Sell return ${sale.invoiceNo}` })).toBeVisible();
    await page.goto(`/sales/${sale.id}`);
    await page.getByRole("link", { name: "Sell return" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      `Sell return: ${sale.invoiceNo}`,
    );
    const rowA = page.locator(`#sale-return-lines tr[data-lot="${lotA}"]`);
    const rowB = page.locator(`#sale-return-lines tr[data-lot="${lotB}"]`);
    await expect(page.locator("#sale-return-lines tbody tr")).toHaveCount(2);
    const qtyB = page.getByRole("textbox", { name: `Units of ${product}, lot ${lotB}, to return` });
    // Lot A sold 20, lot B sold 5 (first expiry first out).
    await expect(rowA).toBeVisible();
    await expect(rowB.locator('[data-col="product"]')).toContainText(lotB);

    // More than lot B sold is refused before anything is sent.
    await qtyB.fill("6");
    await expect(rowB.locator('[data-col="amount"]')).toHaveText("—");
    await page.getByRole("button", { name: "Save return" }).click();
    await expect(rowB).toContainText("Enter a whole number from 1 to 5 Retpack R" + n);
    await qtyB.fill("5");
    await expect(rowB.locator('[data-col="amount"]')).toHaveText("৳45.00");
    await expect(page.locator('[data-total="return"]')).toHaveText("৳45.00");
    await expect(page.locator('[data-total="refund"]')).toHaveText("৳45.00");
    await expect(page.locator('[data-total="credit"]')).toHaveCount(0);
    await page.getByRole("textbox", { name: "Reason or note" }).fill("Doctor changed the dose");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4)
      await page.screenshot({ path: shot("01-return-form", project), fullPage: true });
    await page.getByRole("button", { name: "Save return" }).click();
    const confirm = page.getByRole("dialog", { name: "Take these goods back?" });
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('[data-confirm="refund"]')).toHaveText("Pay back ৳45.00 by Cash.");
    if (n === 1 || n === 4) await page.screenshot({ path: shot("02-confirm", project) });
    await confirm.getByRole("button", { name: "Save return" }).click();

    // The return note.
    await expect(page).toHaveURL(/\/sales\/returns\/[0-9a-f-]{36}\?saved=created$/);
    await expect(page.getByRole("status")).toHaveText(
      "The return is saved. The goods are held in quarantine.",
    );
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/SR\d{4}\/\d{4}/);
    await expect(page.locator('[data-figure="total"]')).toHaveText("৳45.00");
    await expect(page.locator('[data-figure="credit"]')).toHaveText("৳0.00");
    await expect(page.locator('[data-figure="refund"]')).toHaveText("৳45.00");
    await expect(page.locator("#sale-return-view-lines tbody tr")).toHaveCount(1);
    await expect(page.locator("#sale-return-view-lines")).toContainText(lotB);
    await expect(page.locator("main")).toContainText("Doctor changed the dose");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4)
      await page.screenshot({ path: shot("03-return-view", project), fullPage: true });

    // Drawer: ৳45 left it once.
    const register = (await current(page))!;
    expect(register.expectedCash).toBe(before - 4_500);

    // Lot B is used up for returns; a second return of it is refused by the server too.
    const ret = await page.request.get(`/api/v1/sales/${sale.id}/returns`);
    const form = (await ret.json()) as {
      lots: {
        saleLineId: string;
        batchId: string;
        lotNumber: string;
        sold: number;
        returned: number;
      }[];
    };
    const b = form.lots.find((l) => l.lotNumber === lotB)!;
    expect([b.sold, b.returned]).toEqual([5, 5]);
    const again = await page.request.post(`/api/v1/sales/${sale.id}/returns`, {
      data: { lines: [{ saleLineId: b.saleLineId, batchId: b.batchId, quantity: "1" }] },
      headers: { origin, "idempotency-key": `e2e-sr-again-${n}-${Date.now()}` },
    });
    expect(again.status()).toBe(409);
    expect((await current(page))!.expectedCash).toBe(before - 4_500);

    // The sale shows the return and its net; the return link stays (lot A can still come back).
    await page.goto(`/sales/${sale.id}`);
    await expect(page.locator("#sale-returns tbody tr")).toHaveCount(1);
    await expect(page.locator('[data-figure="netAfterReturns"]')).toHaveText(
      "Net of returns: ৳180.00",
    );
    await expect(page.getByRole("link", { name: "Sell return" })).toBeVisible();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4)
      await page.screenshot({ path: shot("04-sale-view", project), fullPage: true });
    await page.getByRole("link", { name: "Sell return" }).click();
    await expect(qtyB).toBeDisabled();

    // Register Details: the refund lowers expected cash and shows by method.
    await page.goto(`/registers/${register.id}`);
    await expect(page.locator('[data-figure="cashRefunds"]')).toHaveText("- ৳45.00");
    await expect(page.locator('[data-refunded="cash"]')).toHaveText("৳45.00");
    await expect(page.locator('[data-figure="refunded"]')).toHaveText("৳45.00");
    await noPageOverflow(page);
    if (n === 1 || n === 4)
      await page.screenshot({ path: shot("05-register", project), fullPage: true });

    // Without an open register the form is not offered.
    await closeRegister(page, origin);
    await page.goto(`/sales/${sale.id}/return`);
    await expect(page.locator("[data-return-blocked]")).toContainText(
      "Open your cash register before taking goods back",
    );
    await expect(page.locator("#sale-return-lines")).toHaveCount(0);
  });

  test("a cashier cannot take goods back", async ({ page, baseURL }) => {
    const origin = baseURL!;
    await signIn(page, "cashier");
    await page.goto("/sales");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: /^Sell return / })).toHaveCount(0);
    const id = "00000000-0000-4000-8000-000000000000";
    await page.goto(`/sales/${id}/return`);
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    const res = await page.request.post(`/api/v1/sales/${id}/returns`, {
      data: { lines: [] },
      headers: { origin, "idempotency-key": `e2e-sr-cashier-${Date.now()}` },
    });
    expect(res.status()).toBe(403);
  });
});
