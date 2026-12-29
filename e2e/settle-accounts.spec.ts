import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { dhakaToday, openNav, signIn } from "./helpers";

async function noSeriousA11y(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}
/** Reads well: no serious accessibility problem and nothing wider than the screen. */
async function pageIsSound(page: Page) {
  await noSeriousA11y(page);
  expect(
    await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    ),
  ).toBeLessThanOrEqual(0);
}
const shot = (page: Page, name: string, project: string) =>
  page.screenshot({ path: `qa-artifacts/P2/${name}-${project}.png` });
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};
type Register = { id: string; expectedCash: number };
const current = async (page: Page) =>
  (
    (await (await page.request.get("/api/v1/registers/current")).json()) as {
      register: Register | null;
    }
  ).register;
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
let calls = 0;
function api(page: Page, origin: string) {
  return async <T = { id: string }>(path: string, data: unknown) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin, "idempotency-key": `e2e-settle-${Date.now()}-${++calls}` },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as T;
  };
}

/** A product with stock, a customer and a supplier of this screen size, and an open register. */
async function setup(page: Page, origin: string, project: string, what: string) {
  const n = NO[project]!;
  const tag = `${what} ${project.replace(/-/g, "_")}`;
  const post = api(page, origin);
  await closeRegister(page, origin);
  const unit = await post("/api/v1/units", {
    name: `Settlepack ${what} ${n}`,
    shortName: "Sp",
    allowDecimal: false,
  });
  const product = `Settlex ${tag}`;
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
  await post(`/api/v1/products/${p.id}/opening-stock`, {
    branchId: main.id,
    lines: [{ quantity: "100", unitCost: "5", lotNumber: `ST-${what}-${n}`, expiryDate: null }],
  });
  const contact = (type: string, firstName: string) =>
    post("/api/v1/contacts", {
      type,
      kind: "individual",
      firstName,
      lastName: tag,
      mobile: "01712340001",
    });
  const buyer = { ...(await contact("customer", "Settlebuyer")), name: `Settlebuyer ${tag}` };
  const seller = { ...(await contact("supplier", "Settleseller")), name: `Settleseller ${tag}` };
  await post("/api/v1/registers", { branchId: main.id, openingCash: "500" });
  return {
    post,
    unitId: unit.id,
    productId: p.id,
    product,
    main,
    buyer,
    seller,
    lot: `ST-${what}-${n}`,
  };
}

test.describe("returns, accounts and dues, cash registers (P2)", () => {
  test("owner: opening balance, payment, advance paid back and the customer ledger", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await setup(page, baseURL!, project, "Dues");

    await openNav(page, "Accounts & Dues", "Opening Balances", isDesktop);
    await expect(page).toHaveURL(/\/accounts\/opening-balances$/);
    await page.getByRole("button", { name: "Add customer opening" }).click();
    const add = page.getByRole("dialog", { name: "Add customer opening" });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByRole("alert")).toBeVisible();
    await expect(add).toContainText("Choose a customer or supplier");
    const picked = add.getByRole("combobox", { name: "Customer" });
    const option = await picked.locator("option", { hasText: s.buyer.name }).getAttribute("value");
    await picked.selectOption(option!);
    await add.getByRole("textbox", { name: "Amount" }).fill("200");
    await expect(add.getByRole("textbox", { name: "Balance date" })).toHaveValue(dhakaToday());
    await add.getByRole("textbox", { name: "Balance date" }).fill("01-12-2026");
    await noSeriousA11y(page);
    await shot(page, "01-opening-dialog", project);
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add).toBeHidden();
    const row = page.locator("#openings-table tbody tr").filter({ hasText: s.buyer.name });
    await expect(row.locator('[data-col="amount"]')).toHaveText("৳200.00");
    await expect(row.locator('[data-col="date"]')).toHaveText("01-12-2026");
    await pageIsSound(page);
    await shot(page, "02-openings", project);

    // Wrong amount: reverse it and enter it again from the ledger.
    await row.getByRole("button", { name: /^Reverse/ }).click();
    const undo = page.getByRole("dialog", { name: /Reverse opening balance/ });
    await undo.getByRole("textbox", { name: "Reason" }).fill("Wrong amount");
    await undo.getByRole("button", { name: /^Reverse/ }).click();
    await expect(row.first()).toContainText("Reversed");
    await row.first().getByRole("link", { name: s.buyer.name }).click();
    await expect(page).toHaveURL(new RegExp(`/customers/${s.buyer.id}/ledger$`));
    await expect(
      page.getByRole("heading", { name: `Customer ledger: ${s.buyer.name}` }),
    ).toBeVisible();
    await page.getByRole("button", { name: /^Add opening balance/ }).click();
    const again = page.getByRole("dialog", { name: `Opening balance: ${s.buyer.name}` });
    await again.getByRole("textbox", { name: "Amount" }).fill("150");
    await again.getByRole("button", { name: "Save" }).click();
    const figure = (key: string) => page.locator(`[data-ledger="${key}"]`);
    await expect(figure("closing")).toHaveText("৳150.00");

    // A credit sale, then ৳250: opening, sale, and ৳50 left as advance.
    const sale = await s.post<{ id: string; invoiceNo: string }>("/api/v1/sales", {
      customerId: s.buyer.id,
      lines: [{ productId: s.productId, quantity: "5" }],
    });
    await page.reload();
    await expect(figure("closing")).toHaveText("৳200.00");
    await page.getByRole("button", { name: /^Receive payment/ }).click();
    const take = page.getByRole("dialog", { name: /Receive payment/ });
    await take.getByRole("textbox", { name: "Amount" }).fill("250");
    await take.getByRole("button", { name: "Receive", exact: true }).click();
    const done = page.locator('[data-customer-payment="done"]');
    await expect(done).toContainText(/Paid on opening balance OB\d{4}\/\d{4}/);
    await expect(done.locator(`[data-paid="${sale.invoiceNo}"]`)).toContainText("৳50.00");
    await expect(done).toContainText("Now due ৳0.00 · Advance ৳50.00");
    await done.getByRole("button", { name: "Close" }).click();
    await expect(figure("closing")).toHaveText("-৳50.00");

    await page.getByRole("button", { name: /^Pay advance back/ }).click();
    const back = page.getByRole("dialog", { name: /Pay advance back/ });
    await expect(back.getByRole("textbox", { name: "Amount" })).toHaveValue("50.00");
    await back.getByRole("textbox", { name: "Amount" }).fill("60");
    await back.getByRole("button", { name: "Pay back" }).click();
    await expect(back).toContainText("The advance balance is only ৳50.00");
    await back.getByRole("textbox", { name: "Amount" }).fill("30");
    await back.getByRole("button", { name: "Pay back" }).click();
    await expect(back).toBeHidden();
    await expect(figure("closing")).toHaveText("-৳20.00");
    const kinds = page.locator("#ledger-table tbody tr[data-kind]");
    await expect(kinds).toHaveCount(6);
    await expect(kinds.last()).toContainText("Advance paid back (Cash)");
    await expect(page.getByRole("link", { name: sale.invoiceNo })).toBeVisible();
    await pageIsSound(page);
    await shot(page, "03-customer-ledger", project);

    // A period with the balance brought forward, and the file.
    await page.getByLabel("From").first().fill(dhakaToday());
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator('tr[data-kind="brought"]')).toContainText("Balance brought forward");
    const file = await page.request.get(
      `/api/v1/accounts/customers/${s.buyer.id}/ledger?format=xlsx`,
    );
    expect(file.status()).toBe(200);
    expect(file.headers()["content-type"]).toContain("spreadsheetml");

    // The dues list and the overview.
    await openNav(page, "Accounts & Dues", "Customer Dues", isDesktop);
    await page.getByRole("searchbox", { name: "Search" }).fill(s.buyer.name);
    await page.getByRole("button", { name: "Search" }).click();
    const due = page.locator("#customer-balances tbody tr");
    await expect(due).toHaveCount(1);
    await expect(due.locator('[data-col="credit"]')).toHaveText("৳20.00");
    await pageIsSound(page);
    await shot(page, "04-customer-dues", project);
    await openNav(page, "Accounts & Dues", "Overview", isDesktop);
    await expect(page).toHaveURL(/\/accounts$/);
    await expect(page.locator('[data-tile="customer-credit"]')).toContainText("৳");
    await pageIsSound(page);
    await shot(page, "05-overview", project);
    await closeRegister(page, baseURL!);
  });

  test("owner: supplier paid from the drawer, returned medicine released and written off", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await setup(page, baseURL!, project, "Held");
    await s.post("/api/v1/purchases", {
      branchId: s.main.id,
      supplierId: s.seller.id,
      referenceNo: "",
      purchaseDate: dhakaToday().split("-").reverse().join("-"),
      status: "received",
      payTermValue: "",
      payTermUnit: "",
      discount: { type: "none", value: "" },
      note: "",
      lines: [
        {
          productId: s.productId,
          unitId: s.unitId,
          quantity: "20",
          unitCost: "5",
          lotNumber: `${s.lot}-P`,
          noExpiry: true,
        },
      ],
    });
    await s.post("/api/v1/accounts/opening-balances", {
      side: "supplier_due",
      contactId: s.seller.id,
      branchId: s.main.id,
      amount: "40",
      balanceDate: "01-12-2026",
      note: "",
    });

    // The supplier's page shows the opening balance with the purchase, and opens the ledger.
    await page.goto(`/suppliers/${s.seller.id}`);
    await expect(page.locator('[data-total="supplier-due"]')).toHaveText("৳140.00");
    await expect(page.locator("#supplier-due-table tbody tr")).toHaveCount(2);
    await page.getByRole("link", { name: "Ledger" }).click();
    await expect(page.locator('[data-ledger="closing"]')).toHaveText("৳140.00");
    await page.getByRole("button", { name: /^Pay: / }).click();
    const pay = page.getByRole("dialog", { name: /^Pay: / });
    await pay.getByRole("textbox", { name: "Amount" }).fill("60");
    await pay.getByRole("checkbox", { name: /Paid from my cash register/ }).check();
    await noSeriousA11y(page);
    await shot(page, "06-pay-from-drawer", project);
    await pay.getByRole("button", { name: "Save payment" }).click();
    await expect(pay).toBeHidden();
    await expect(page.locator('[data-ledger="closing"]')).toHaveText("৳80.00");
    await expect(page.locator('tr[data-kind="supplier_payment"]')).toHaveCount(2);
    await pageIsSound(page);
    await shot(page, "07-supplier-ledger", project);

    // A walk-in return: ৳40 back, four units held.
    const sale = await s.post<{ id: string; invoiceNo: string }>("/api/v1/sales", {
      lines: [{ productId: s.productId, quantity: "4" }],
      payments: [{ method: "cash", amount: "40" }],
    });
    const form = (await (await page.request.get(`/api/v1/sales/${sale.id}/returns`)).json()) as {
      lots: { saleLineId: string; batchId: string }[];
    };
    const ret = await s.post<{ id: string; refNo: string }>(`/api/v1/sales/${sale.id}/returns`, {
      lines: [{ ...form.lots[0]!, quantity: "4" }],
      refundMethod: "cash",
      note: "Unopened",
    });

    await openNav(page, "Returns", "List Sell Return", isDesktop);
    await page.getByRole("searchbox", { name: "Search" }).fill(ret.refNo);
    await page.getByRole("button", { name: "Search" }).click();
    const row = page.locator("#sell-returns-table tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-col="refund"]')).toContainText("৳40.00");
    await expect(row.getByRole("link", { name: sale.invoiceNo })).toBeVisible();
    await pageIsSound(page);
    await shot(page, "08-sell-returns", project);
    await row.getByRole("link", { name: `View ${ret.refNo}` }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/returns/${ret.id}$`));

    await openNav(page, "Returns", "Held Medicines", isDesktop);
    await page.getByRole("searchbox", { name: "Search" }).fill(s.product);
    await page.getByRole("button", { name: "Search" }).click();
    const held = page.locator("#held-table tbody tr");
    await expect(held).toHaveCount(1);
    await expect(held.locator('[data-col="quantity"]')).toHaveText(/^4 Settlepack/);
    await pageIsSound(page);
    await shot(page, "09-held", project);
    await held.getByRole("button", { name: /^Put back in stock/ }).click();
    const release = page.getByRole("dialog", { name: "Put back in stock" });
    await release.getByRole("textbox", { name: "Quantity" }).fill("9");
    await release.getByRole("textbox", { name: "Reason" }).fill("Sealed strip");
    await release.getByRole("button", { name: "Put back in stock" }).click();
    await expect(release).toContainText("Only 4 are held");
    await release.getByRole("textbox", { name: "Quantity" }).fill("3");
    await noSeriousA11y(page);
    await release.getByRole("button", { name: "Put back in stock" }).click();
    await expect(release).toBeHidden();
    await expect(held.locator('[data-col="quantity"]')).toHaveText(/^1 Settlepack/);
    await held.getByRole("button", { name: /^Write off/ }).click();
    const off = page.getByRole("dialog", { name: "Write off returned medicine" });
    await off.getByRole("textbox", { name: "Reason" }).fill("Damaged strip");
    await off.getByRole("button", { name: "Write off" }).click();
    await expect(off).toBeHidden();
    await expect(page.locator("#held-table")).toContainText("No matching");
    await page.getByRole("link", { name: "History" }).click();
    await page.getByRole("searchbox", { name: "Search" }).fill(s.product);
    await page.getByRole("button", { name: "Search" }).click();
    await expect(page.locator("#held-history-table tbody tr")).toHaveCount(3);
    await pageIsSound(page);
    await shot(page, "10-held-history", project);

    // The register: ৳500 + ৳40 sale - ৳40 return - ৳60 to the supplier.
    await page.goto("/registers/current");
    const cash = (key: string) => page.locator(`#register-cash [data-figure="${key}"]`);
    await expect(cash("cashSuppliers")).toHaveText("- ৳60.00");
    await expect(cash("expected")).toHaveText("৳440.00");
    await expect(page.locator('#register-methods [data-suppliers="cash"]')).toHaveText("৳60.00");
    await pageIsSound(page);
    await shot(page, "11-register", project);
    await closeRegister(page, baseURL!);
    await page.goto("/registers");
    const href = await page.getByRole("link", { name: /CSV/ }).getAttribute("href");
    const file = await page.request.get(href!);
    expect(file.status()).toBe(200);
    expect(await file.text()).toContain("Paid To Suppliers");
  });

  test("cashier: sees returns but neither accounts nor held medicine", async ({ page }, info) => {
    const isDesktop = info.project.name.startsWith("desktop");
    await signIn(page, "cashier");
    await openNav(page, "Returns", "List Sell Return", isDesktop);
    await expect(page.getByRole("heading", { name: "List Sell Return" })).toBeVisible();
    if (!isDesktop) await page.getByRole("button", { name: "Open menu" }).click();
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("button", { name: "Accounts & Dues" })).toHaveCount(0);
    await expect(nav.getByRole("link", { name: "Held Medicines" })).toHaveCount(0);
    for (const path of ["/accounts", "/accounts/customers", "/stock/quarantine"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        /permission|allowed|access/i,
      );
    }
  });
});
