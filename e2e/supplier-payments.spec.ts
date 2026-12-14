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

/** A unit, a supplier and a product, made through the API. */
async function seed(page: Page, baseURL: string, project: string) {
  const tag = project.replace(/-/g, "_");
  const n = NO[project]!;
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(path, { data, headers: { origin: baseURL } });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string };
  };
  // No project tag in unit or supplier names: other specs count rows that carry their tag.
  const unit = await post("/api/v1/units", {
    name: `Syringe Y${n}`,
    shortName: "Syr",
    allowDecimal: false,
  });
  const supplierName = `Paysup S${n}`;
  const supplier = await post("/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: supplierName,
    mobile: "01811223355",
    payTermValue: "15",
    payTermUnit: "days",
  });
  const name = `Payvex ${tag}`;
  await post("/api/v1/products", {
    name,
    barcodeType: "c128",
    unitId: unit.id,
    purchasePrice: "9",
    sellingPrice: "12",
    packs: [],
    barcodes: [],
  });
  return { tag, name, supplierName, supplier, n };
}

test.describe("supplier payments (M04.03)", () => {
  test("owner pays while buying, adds and reverses a payment, then pays the supplier", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await seed(page, baseURL!, project);

    // Buy 20 at ৳9.00 = ৳180.00 and hand over part of the money at once.
    await openNav(page, "Purchases", "Add Purchase", isDesktop);
    const searchBox = page.getByRole("searchbox", {
      name: "Search products by name or SKU, or scan a barcode",
    });
    await searchBox.fill(`payvex ${s.tag}`);
    await page.getByRole("button", { name: `Add ${s.name}` }).click();
    const line = page.getByRole("group", { name: `Line 1: ${s.name}` });
    await line.getByLabel("Quantity").fill("20");
    await line.getByLabel("No expiry date").check();
    await page.getByLabel("Supplier").selectOption({ label: s.supplierName });
    const totals = page.locator("dl[aria-live]");
    await expect(totals.locator('[data-total="total"]')).toHaveText("৳180.00");
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳180.00");
    const paidNow = page.getByLabel("Paid now (৳, optional)");
    // An Ordered purchase takes no money: the fields go away.
    await page.getByLabel("Purchase status").selectOption("ordered");
    await expect(paidNow).toHaveCount(0);
    await page.getByLabel("Purchase status").selectOption("received");
    await paidNow.fill("200");
    await expect(totals.locator('[data-total="due"]')).toHaveText("—");
    const save = page.getByRole("button", { name: "Save purchase" });
    await save.click();
    await expect(page.getByText("The payment cannot be more than the grand total")).toBeVisible();
    await expect(paidNow).toBeFocused();
    await expect(page).toHaveURL(/\/purchases\/new$/);
    await paidNow.fill("80");
    await page.getByLabel("Payment method").selectOption("bkash");
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳100.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.03/form-${project}.png`, fullPage: true });
    await save.click();
    await expect(page).toHaveURL(/\/purchases\/[0-9a-f-]{36}\?saved=createdReceived$/);
    const purchaseUrl = page.url().replace(/\?.*$/, "");
    const reference = (await page.getByRole("heading", { level: 1 }).innerText())
      .replace("Purchase details:", "")
      .trim();

    const viewTotals = page.locator("#purchase-totals");
    await expect(viewTotals.locator('[data-total="paid"]')).toHaveText("৳80.00");
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳100.00");
    const details = page.locator("dl").first();
    await expect(details).toContainText("Partial");
    await expect(details).toContainText("Due date");
    const payRows = page.locator("#purchase-payments-table tbody tr");
    await expect(payRows).toHaveCount(1);
    await expect(payRows.nth(0)).toContainText(dhakaToday());
    await expect(payRows.nth(0)).toContainText("bKash");
    await expect(payRows.nth(0).locator("[data-amount]")).toHaveText("৳80.00");

    // Add payment: what is due is offered; more than that is refused by the server.
    await page.getByRole("button", { name: `Add payment: ${reference}` }).click();
    const dialog = page.getByRole("dialog", { name: `Add payment: ${reference}` });
    await expect(dialog).toContainText("৳100.00 is due on this purchase.");
    const amount = dialog.getByLabel("Amount (৳)");
    await expect(amount).toHaveValue("100.00");
    await expect(dialog.getByLabel("Paid on")).toHaveValue(dhakaToday());
    await amount.fill("150");
    await dialog.getByRole("button", { name: "Save payment" }).click();
    await expect(dialog.getByText("Only ৳100.00 is due")).toBeVisible();
    await expect(amount).toBeFocused();
    await dialog.getByLabel("Paid on").fill("31-02-2026");
    await dialog.getByRole("button", { name: "Save payment" }).click();
    await expect(dialog.getByText("Enter the payment date as DD-MM-YYYY")).toBeVisible();
    await noSeriousA11y(page);
    await page.screenshot({ path: `qa-artifacts/M04.03/dialog-${project}.png` });
    await dialog.getByLabel("Paid on").fill(dhakaToday());
    await amount.fill("60");
    await dialog.getByLabel("Payment method").selectOption("cheque");
    await dialog.getByLabel("Reference (optional)").fill(`CHQ-${s.n}`);
    await dialog.getByRole("button", { name: "Save payment" }).click();
    await expect(dialog).toBeHidden();
    await expect(payRows).toHaveCount(2);
    await expect(payRows.nth(1)).toContainText("Cheque");
    await expect(payRows.nth(1)).toContainText(`CHQ-${s.n}`);
    await expect(viewTotals.locator('[data-total="paid"]')).toHaveText("৳140.00");
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳40.00");

    // Reverse the cheque: a reason is needed; the payment stays, an opposite entry is added.
    await payRows
      .nth(1)
      .getByRole("button", { name: /^Reverse/ })
      .click();
    const rev = page.getByRole("dialog", { name: "Reverse payment" });
    await expect(rev).toContainText(`৳60.00 paid on ${dhakaToday()}`);
    await rev.getByRole("button", { name: "Reverse" }).click();
    await expect(rev.getByRole("alert")).toHaveText("Say why the payment is reversed");
    await expect(rev.getByLabel("Reason")).toBeFocused();
    await rev.getByLabel("Reason").fill("Cheque bounced");
    await rev.getByRole("button", { name: "Reverse" }).click();
    await expect(rev).toBeHidden();
    await expect(payRows).toHaveCount(3);
    await expect(payRows.nth(1)).toContainText("Reversed");
    await expect(payRows.nth(1).getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
    await expect(payRows.nth(2)).toContainText("Reversal");
    await expect(payRows.nth(2).locator("[data-amount]")).toHaveText("-৳60.00");
    await expect(payRows.nth(2).getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
    // The payments fit the screen: nothing to scroll sideways.
    expect(
      await page
        .locator("#purchase-payments-table")
        .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳100.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.03/view-${project}.png`, fullPage: true });

    // The list: payment status and payment due, and a filter on them.
    await page.goto(`/purchases?q=${encodeURIComponent(reference)}`);
    const filters = page.getByRole("region", { name: "Filters" });
    await filters.getByLabel("Payment Status").selectOption("partial");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/payment=partial/);
    const listRows = page.locator("#purchases-table tbody tr");
    await expect(listRows).toHaveCount(1);
    await expect(listRows.locator('[data-col="paymentStatus"]')).toHaveText("Partial");
    await expect(listRows.locator('[data-col="due"]')).toHaveText("৳100.00");
    const sums = page.locator("#purchases-grand-total");
    await expect(sums.locator('[data-sum="total"]')).toHaveText("৳180.00");
    await expect(sums.locator('[data-sum="paid"]')).toHaveText("৳80.00");
    await expect(sums.locator('[data-sum="due"]')).toHaveText("৳100.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.03/list-${project}.png`, fullPage: true });
    await filters.getByLabel("Payment Status").selectOption("paid");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No matching records")).toBeVisible();
    const csv = await page.request.get(
      `/api/v1/purchases/export?q=${encodeURIComponent(reference)}`,
    );
    expect(await csv.text()).toContain(",Received,180.00,0.00,180.00,80.00,100.00,Partial,");

    // The supplier: what is owed, purchase by purchase, and one payment for all of it.
    await page.goto(`/suppliers?q=${encodeURIComponent(s.supplierName)}`);
    const supRow = page.locator("#suppliers-table tbody tr");
    await expect(supRow).toHaveCount(1);
    await expect(supRow.locator('[data-col="purchaseDue"]')).toHaveText("৳100.00");
    await expect(supRow.getByRole("button", { name: `Pay: ${s.supplierName}` })).toBeVisible();
    await noPageOverflow(page);
    await supRow.getByRole("link", { name: `View ${s.supplierName}` }).click();
    await expect(page).toHaveURL(new RegExp(`/suppliers/${s.supplier.id}$`));
    const owed = page.getByRole("region", { name: "Purchases due" });
    await expect(owed.locator("#supplier-due-table tbody tr")).toHaveCount(1);
    await expect(owed.getByRole("link", { name: reference })).toBeVisible();
    await expect(owed.locator('[data-total="supplier-due"]')).toHaveText("৳100.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M04.03/supplier-${project}.png`, fullPage: true });
    await owed.getByRole("button", { name: `Pay: ${s.supplierName}` }).click();
    const payAll = page.getByRole("dialog", { name: `Pay: ${s.supplierName}` });
    await expect(payAll).toContainText("৳100.00 is due to this supplier.");
    await expect(payAll.getByLabel("Amount (৳)")).toHaveValue("100.00");
    await payAll.getByLabel("Payment method").selectOption("bank");
    await payAll.getByRole("button", { name: "Save payment" }).click();
    await expect(payAll).toBeHidden();
    await expect(owed).toContainText("Nothing is due to this supplier at your business locations.");
    await expect(owed.getByRole("button", { name: /^Pay/ })).toHaveCount(0);
    await page.goto(`/suppliers?q=${encodeURIComponent(s.supplierName)}`);
    await expect(supRow.locator('[data-col="purchaseDue"]')).toHaveText("৳0.00");
    await expect(supRow.getByRole("button", { name: /^Pay/ })).toHaveCount(0);

    // Paid in full: nothing more to add; the history shows all four entries.
    await page.goto(purchaseUrl);
    await expect(page.locator("dl").first()).toContainText("Paid");
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳0.00");
    await expect(payRows).toHaveCount(4);
    await expect(payRows.nth(3)).toContainText("Bank transfer");
    await expect(page.getByRole("button", { name: /^Add payment/ })).toHaveCount(0);
    // Printed, the invoice carries the payments but no buttons.
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#purchase-payments-table")).toBeVisible();
    await expect(payRows.nth(3).getByRole("button", { name: /^Reverse/ })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
  });

  test("cashier cannot read or record supplier payments", async ({ page, baseURL }) => {
    await signIn(page, "cashier");
    const id = "00000000-0000-4000-8000-000000000000";
    const headers = { origin: baseURL!, "idempotency-key": "e2e-cashier-payment-0001" };
    const data = { amount: "1", method: "cash", paidOn: "2026-01-01" };
    expect((await page.request.get(`/api/v1/purchases/${id}/payments`)).status()).toBe(403);
    expect(
      (await page.request.post(`/api/v1/purchases/${id}/payments`, { data, headers })).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(`/api/v1/supplier-payments/${id}/reverse`, {
          data: { reason: "No reason" },
          headers,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(`/api/v1/contacts/${id}/supplier-payments`, { data, headers })
      ).status(),
    ).toBe(403);
    expect((await page.request.get(`/api/v1/contacts/${id}/supplier-payments`)).status()).toBe(403);
  });
});
