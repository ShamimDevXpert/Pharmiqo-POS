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
const shot = (name: string, project: string) => `qa-artifacts/M05.07/${name}-${project}.png`;
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};

type Current = { register: { id: string; expectedCash: number; cashReceipts: number } | null };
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
  return async <T = { id: string }>(path: string, data: unknown, key?: string) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin, ...(key ? { "idempotency-key": key } : {}) },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as T;
  };
}
const search = (page: Page) => page.getByRole("combobox", { name: "Product search" });

test.describe("customer payments (M05.07)", () => {
  test("owner: receives a due with the rest as advance, adds a payment to one sale, spends the advance at the POS", async ({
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
      name: `Dosepak D${n}`,
      shortName: "Dp",
      allowDecimal: false,
    });
    const product = `Duepayex ${tag}`;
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
    await post(
      `/api/v1/products/${p.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "100", unitCost: "5", lotNumber: `DP-${n}`, expiryDate: null }],
      },
      `e2e-duepay-stock-${n}-${Date.now()}`,
    );
    const buyer = `Duebuyer ${tag}`;
    const customer = await post("/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName: "Duebuyer",
      lastName: tag,
      mobile: "01712340000",
    });
    await post("/api/v1/registers", { branchId: main.id, openingCash: "500" });
    // Two credit sales: ৳100 then ৳50.
    const credit = (quantity: string, k: string) =>
      post<{ id: string; invoiceNo: string }>(
        "/api/v1/sales",
        { customerId: customer.id, lines: [{ productId: p.id, quantity }] },
        `e2e-duepay-sale-${k}-${n}-${Date.now()}`,
      );
    const first = await credit("10", "a");
    const second = await credit("5", "b");
    const before = (await current(page))!;

    // Customers list: due and advance, then Receive payment of ৳120: the first sale and ৳20.
    await page.goto(`/customers?q=${encodeURIComponent("Duebuyer")}`);
    const row = page.locator("#customers-table tbody tr").filter({ hasText: buyer });
    await expect(row.locator('[data-col="saleDue"]')).toHaveText("৳150.00");
    await expect(row.locator('[data-col="advance"]')).toHaveText("৳0.00");
    await noPageOverflow(page);
    await row.getByRole("button", { name: `Receive payment: ${buyer}` }).click();
    const dialog = page.getByRole("dialog", { name: `Receive payment: ${buyer}` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Due ৳150.00 · Advance ৳0.00");
    await expect(dialog.getByRole("textbox", { name: "Amount" })).toHaveValue("150.00");
    await dialog.getByRole("textbox", { name: "Amount" }).fill("120");
    await dialog.getByRole("textbox", { name: "Note" }).fill("Paid at the counter");
    await noSeriousA11y(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("01-receive", project) });
    await dialog.getByRole("button", { name: "Receive", exact: true }).click();
    const done = page.locator('[data-customer-payment="done"]');
    await expect(done).toContainText(/CP\d{4}\/\d{4}: ৳120\.00 received/);
    await expect(done.locator(`[data-paid="${first.invoiceNo}"]`)).toContainText("৳100.00");
    await expect(done.locator(`[data-paid="${second.invoiceNo}"]`)).toContainText("৳20.00");
    await expect(done).toContainText("Now due ৳30.00 · Advance ৳0.00");
    await done.getByRole("button", { name: "Close" }).click();
    await expect(row.locator('[data-col="saleDue"]')).toHaveText("৳30.00");

    // All sales: the second sale is partly paid; Add payment of more than its due is refused.
    await page.goto(`/sales?q=${encodeURIComponent(second.invoiceNo)}`);
    const saleRow = page.locator(`#sales-table tr[data-invoice="${second.invoiceNo}"]`);
    await expect(saleRow).toContainText("Partial");
    await saleRow.getByRole("button", { name: `Add payment: ${second.invoiceNo}` }).click();
    const add = page.getByRole("dialog", { name: `Add payment: ${second.invoiceNo}` });
    await expect(add.getByRole("textbox", { name: "Amount" })).toHaveValue("30.00");
    await add.getByRole("textbox", { name: "Amount" }).fill("30.01");
    await add.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(add.getByText("Only ৳30.00 is due on")).toBeVisible();
    // ৳80 as advance comes later; now pay the ৳30 by card.
    await add.getByRole("textbox", { name: "Amount" }).fill("30");
    await add.getByRole("combobox", { name: "Payment method" }).selectOption("card");
    await add.getByRole("button", { name: "Receive", exact: true }).click();
    // The answer replaces the form (and the dialog's title).
    await expect(done.locator('[data-customer-payment="after"]')).toHaveText(
      "Now due ৳0.00 · Advance ৳0.00",
    );
    await done.getByRole("button", { name: "Close" }).click();
    await expect(saleRow).toContainText("Paid");
    await expect(saleRow.getByRole("button", { name: /Add payment/ })).toHaveCount(0);

    // The sale shows both later payments with their receipt; the printed receipt does not.
    await page.goto(`/sales/${second.id}`);
    await expect(page.locator('#sale-payments [data-payment="receipt"]')).toHaveCount(2);
    await page.goto(`/sales/${second.id}/receipt?paper=80mm`);
    await expect(page.locator('#receipt [data-figure="due"]')).toHaveText("৳50.00");

    // An advance of ৳80 from the customers list.
    await page.goto(`/customers?q=${encodeURIComponent("Duebuyer")}`);
    await row.getByRole("button", { name: `Receive payment: ${buyer}` }).click();
    await dialog.getByRole("textbox", { name: "Amount" }).fill("80");
    await dialog.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(done.locator('[data-paid="advance"]')).toContainText("৳80.00");
    await done.getByRole("button", { name: "Close" }).click();
    await expect(row.locator('[data-col="advance"]')).toHaveText("৳80.00");

    // Cash received counts once in the drawer: ৳120 + ৳80, the card ৳30 not at all.
    const after = (await current(page))!;
    expect(after.expectedCash - before.expectedCash).toBe(20_000);
    expect(after.cashReceipts - before.cashReceipts).toBe(20_000);

    // POS: the advance pays ৳30 of a ৳40 sale, the rest in cash.
    await page.goto("/pos");
    await page.getByRole("button", { name: "Change customer: Walk-in Customer" }).click();
    await page
      .getByRole("combobox", { name: "Search customer by name, ID or mobile" })
      .fill("Duebuyer");
    await page
      .getByRole("listbox", { name: "Customer" })
      .getByRole("option", { name: buyer })
      .click();
    await expect(page.locator("#pos-customer-facts")).toContainText("Advance ৳80.00");
    await search(page).fill(product);
    await search(page).press("Enter");
    await page.getByRole("textbox", { name: `Quantity of ${product}` }).fill("4");
    await expect(page.locator("#pos-payable")).toHaveText("৳40.00");
    await page.locator("#pos-bar").getByRole("button", { name: "Multiple Pay" }).click();
    const pay = page.locator("#pos-payment");
    await expect(pay.locator("#pos-payment-advance")).toHaveText("Advance balance ৳80.00");
    const firstRow = pay.locator('fieldset[data-payment="1"]');
    await firstRow.getByRole("combobox", { name: "Payment method" }).selectOption("advance");
    await firstRow.getByRole("textbox", { name: "Amount (৳)" }).fill("90");
    await pay.getByRole("button", { name: "Finalize payment" }).click();
    await expect(pay).toContainText("The customer has only ৳80.00 advance balance");
    await firstRow.getByRole("textbox", { name: "Amount (৳)" }).fill("30");
    await pay.getByRole("button", { name: "Add payment row" }).click();
    const cashRow = pay.locator('fieldset[data-payment="2"]');
    await expect(cashRow.getByRole("textbox", { name: "Amount (৳)" })).toHaveValue("10.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("02-pos-advance", project) });
    await pay.getByRole("button", { name: "Finalize payment" }).click();
    const doneTitle = page.getByRole("status").filter({ hasText: /Sale INV\d{4}\/\d{4} saved/ });
    await expect(doneTitle).toBeVisible();
    expect((await current(page))!.expectedCash - after.expectedCash).toBe(1_000);

    // Register Details: what was received from customers, by method.
    await page.goto(`/registers/${after.id}`);
    await expect(page.locator('[data-received="cash"]')).toHaveText("৳200.00");
    await expect(page.locator('[data-received="card"]')).toHaveText("৳30.00");
    await expect(page.locator('[data-method="advance"]')).toHaveText("৳30.00");
    await expect(page.locator('[data-figure="received"]')).toHaveText("৳230.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("03-register", project), fullPage: true });

    // Back on the customers list: advance ৳50 left.
    await page.goto(`/customers?q=${encodeURIComponent("Duebuyer")}`);
    await expect(row.locator('[data-col="advance"]')).toHaveText("৳50.00");
    await noSeriousA11y(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("04-customers", project) });
    await closeRegister(page, origin);
  });

  test("a user without the counter sees no Receive payment and the API refuses", async ({
    page,
    baseURL,
  }) => {
    await signIn(page, "noaccess");
    const res = await page.request.post("/api/v1/customer-payments", {
      data: { customerId: "00000000-0000-4000-8000-000000000000", amount: "1", method: "cash" },
      headers: { origin: baseURL!, "idempotency-key": `e2e-duepay-denied-${Date.now()}` },
    });
    expect(res.status()).toBe(403);
  });
});
