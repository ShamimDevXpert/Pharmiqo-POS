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
const shot = (name: string, project: string) => `qa-artifacts/M04.04/${name}-${project}.png`;

/** A unit, a supplier, a product and a received purchase of 20 at ৳9.00 with ৳80.00 paid. */
async function seed(page: Page, baseURL: string, project: string) {
  const tag = project.replace(/-/g, "_");
  const n = NO[project]!;
  const post = async (path: string, data: unknown, key?: string) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin: baseURL, ...(key ? { "idempotency-key": key } : {}) },
    });
    expect(res.status(), `${path} ${await res.text()}`).toBe(201);
    return (await res.json()) as { id: string };
  };
  // No project tag in unit or supplier names: other specs count rows that carry their tag.
  const unit = await post("/api/v1/units", {
    name: `Pouch R${n}`,
    shortName: "Pch",
    allowDecimal: false,
  });
  const supplierName = `Retsup R${n}`;
  const supplier = await post("/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: supplierName,
    mobile: "01811223366",
  });
  const name = `Retvex ${tag}`;
  const product = await post("/api/v1/products", {
    name,
    barcodeType: "c128",
    unitId: unit.id,
    purchasePrice: "9",
    sellingPrice: "12",
    packs: [],
    barcodes: [],
  });
  const me = (await (await page.request.get("/api/v1/me")).json()) as {
    branches: { id: string; name: string }[];
  };
  const purchase = await post(
    "/api/v1/purchases",
    {
      branchId: me.branches.find((b) => b.name === "Main Branch")!.id,
      supplierId: supplier.id,
      referenceNo: "",
      purchaseDate: isoToday(),
      status: "received",
      payTermValue: "",
      payTermUnit: "",
      discount: { type: "none", value: "" },
      note: "",
      payment: { amount: "80", method: "cash" },
      lines: [
        {
          productId: product.id,
          unitId: unit.id,
          quantity: "20",
          unitCost: "9.00",
          lotNumber: `LOT-R${n}`,
          noExpiry: true,
        },
      ],
    },
    `e2e-return-purchase-${n}-${Date.now()}`,
  );
  return { tag, name, supplierName, supplier, purchase, n };
}

test.describe("purchase returns (M04.04)", () => {
  test("owner returns part of a purchase, takes a refund, adjusts the rest and undoes it", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await seed(page, baseURL!, project);

    // From the purchase: nothing returned yet, and a Return button.
    await page.goto(`/purchases/${s.purchase.id}`);
    const purchaseRef = (await page.getByRole("heading", { level: 1 }).innerText())
      .replace("Purchase details:", "")
      .trim();
    const onPurchase = page.getByRole("region", { name: "Returns" });
    await expect(onPurchase).toContainText("Nothing of this purchase has been returned.");
    await page.getByRole("link", { name: "Return", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/purchase-returns/new\\?purchase=${s.purchase.id}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add purchase return");
    await expect(page.locator("main")).toContainText(purchaseRef);
    await expect(page.locator("main")).toContainText(s.supplierName);

    // The form: nothing entered, too much, then 5 of 20.
    const qty = page.getByLabel(`Return quantity of ${s.name}`);
    const total = page.locator('[data-total="return"]');
    const postBtn = page.getByRole("button", { name: "Post return" });
    await expect(page.getByLabel("Return date")).toHaveValue(dhakaToday());
    await postBtn.click();
    await expect(page.getByText("Enter a quantity for at least one product")).toBeVisible();
    await expect(qty).toBeFocused();
    await qty.fill("25");
    await postBtn.click();
    await expect(page.getByText("Enter a whole number from 1 to 20 Pch")).toBeVisible();
    await expect(qty).toBeFocused();
    await expect(total).toHaveText("৳0.00");
    await qty.fill("5");
    await expect(page.locator('#return-lines-table [data-col="amount"]')).toHaveText("৳45.00");
    await expect(total).toHaveText("৳45.00");
    await page.getByLabel("Return date").fill("31-02-2026");
    await postBtn.click();
    await expect(page.getByText("Enter the return date as DD-MM-YYYY")).toBeVisible();
    await page.getByLabel("Return date").fill(dhakaToday());
    await page.getByLabel("Reason or note (optional)").fill("Damaged strips");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("form", project), fullPage: true });
    await postBtn.click();
    const confirm = page.getByRole("dialog", { name: "Post this return?" });
    await expect(confirm).toContainText(
      `5 unit(s) worth ৳45.00 leave the stock of purchase ${purchaseRef} now.`,
    );
    // Cancel changes nothing.
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    await expect(page).toHaveURL(/\/purchase-returns\/new/);
    await postBtn.click();
    await confirm.getByRole("button", { name: "Yes, post the return" }).click();
    await expect(page).toHaveURL(/\/purchase-returns\/[0-9a-f-]{36}\?saved=created$/);
    const returnUrl = page.url().replace(/\?.*$/, "");
    await expect(page.getByRole("status")).toContainText("The return is posted.");
    const reference = (await page.getByRole("heading", { level: 1 }).innerText())
      .replace("Purchase return:", "")
      .trim();
    expect(reference).toMatch(/^PR\d{4}\/\d{4,}$/);

    const totals = page.locator("#return-totals");
    const details = page.locator("dl").first();
    await expect(totals.locator('[data-total="total"]')).toHaveText("৳45.00");
    await expect(totals.locator('[data-total="settled"]')).toHaveText("৳0.00");
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳45.00");
    await expect(details).toContainText("Damaged strips");
    await expect(details).toContainText("Due");
    await expect(page.locator("#return-view-lines tbody tr")).toHaveCount(1);
    await expect(page.locator('#return-view-lines [data-col="quantity"]')).toHaveText("5 Pch");
    await expect(page.locator("main")).toContainText("Nothing has been refunded or adjusted");

    // A refund: no more than the supplier owes.
    await page.getByRole("button", { name: `Record refund: ${reference}` }).click();
    const refund = page.getByRole("dialog", { name: `Record refund: ${reference}` });
    await expect(refund).toContainText("The supplier still owes ৳45.00 for this return.");
    const amount = refund.getByLabel("Amount (৳)");
    await expect(amount).toHaveValue("45.00");
    await expect(refund.getByLabel("Received on")).toHaveValue(dhakaToday());
    await amount.fill("50");
    await refund.getByRole("button", { name: "Save refund" }).click();
    await expect(refund.getByText("Only ৳45.00 is due on this return")).toBeVisible();
    await expect(amount).toBeFocused();
    await noSeriousA11y(page);
    await page.screenshot({ path: shot("refund", project) });
    await amount.fill("15");
    await refund.getByLabel("Payment method").selectOption("bkash");
    await refund.getByLabel("Reference (optional)").fill(`RF-${s.n}`);
    await refund.getByRole("button", { name: "Save refund" }).click();
    await expect(refund).toBeHidden();
    const rows = page.locator("#return-settlements-table tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.nth(0)).toContainText("Refund (bKash)");
    await expect(rows.nth(0)).toContainText(`RF-${s.n}`);
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳30.00");
    await expect(details).toContainText("Partly settled");

    // The rest is set against what the purchase still owes (৳100.00): no money moves.
    await page.getByRole("button", { name: `Set against purchase: ${reference}` }).click();
    const adjust = page.getByRole("dialog", { name: `Set against purchase: ${reference}` });
    await expect(adjust).toContainText("Up to ৳30.00 can be set against");
    await expect(adjust.getByLabel("Payment method")).toBeHidden();
    await expect(adjust.getByLabel("Amount (৳)")).toHaveValue("30.00");
    await adjust.getByRole("button", { name: "Save adjustment" }).click();
    await expect(adjust).toBeHidden();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText("Set against the purchase");
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳0.00");
    await expect(details).toContainText("Settled");
    await expect(page.getByRole("button", { name: /^Record refund/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Set against purchase/ })).toHaveCount(0);

    // The purchase shows the adjustment among its payments, without a Reverse button of its own.
    await page.goto(`/purchases/${s.purchase.id}`);
    const viewTotals = page.locator("#purchase-totals");
    const payRows = page.locator("#purchase-payments-table tbody tr");
    await expect(viewTotals.locator('[data-total="paid"]')).toHaveText("৳110.00");
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳70.00");
    await expect(payRows).toHaveCount(2);
    await expect(payRows.nth(1)).toContainText("Purchase return");
    await expect(payRows.nth(1)).toContainText("Managed on the purchase return");
    await expect(payRows.nth(1).getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
    await expect(payRows.nth(0).getByRole("button", { name: /^Reverse/ })).toHaveCount(1);
    const returnRows = onPurchase.locator("#purchase-returns-table tbody tr");
    await expect(returnRows).toHaveCount(1);
    await expect(returnRows).toContainText("Settled");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("purchase", project), fullPage: true });
    await returnRows.getByRole("link", { name: reference }).click();
    await expect(page).toHaveURL(returnUrl);

    // Undo the adjustment: a reason is needed; the entry stays and the purchase owes again.
    await rows
      .nth(1)
      .getByRole("button", { name: /^Reverse/ })
      .click();
    const rev = page.getByRole("dialog", { name: "Reverse entry" });
    await expect(rev).toContainText(`the adjustment of ৳30.00 made on ${dhakaToday()}`);
    await rev.getByRole("button", { name: "Reverse" }).click();
    await expect(rev.getByRole("alert")).toBeVisible();
    await expect(rev.getByLabel("Reason")).toBeFocused();
    await rev.getByLabel("Reason").fill("Supplier will refund instead");
    await rev.getByRole("button", { name: "Reverse" }).click();
    await expect(rev).toBeHidden();
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText("Reversed");
    await expect(rows.nth(2)).toContainText("Reversal");
    await expect(rows.nth(2).locator("[data-amount]")).toHaveText("-৳30.00");
    await expect(rows.nth(2).getByRole("button", { name: /^Reverse/ })).toHaveCount(0);
    await expect(totals.locator('[data-total="settled"]')).toHaveText("৳15.00");
    await expect(totals.locator('[data-total="due"]')).toHaveText("৳30.00");
    expect(
      await page
        .locator("#return-settlements-table")
        .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth),
    ).toBeLessThanOrEqual(0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("view", project), fullPage: true });
    // Printed, the note carries the entries but no buttons.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByText("Purchase return note")).toBeVisible();
    await expect(rows.nth(0).getByRole("button", { name: /^Reverse/ })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await page.goto(`/purchases/${s.purchase.id}`);
    await expect(viewTotals.locator('[data-total="due"]')).toHaveText("৳100.00");
    await expect(payRows).toHaveCount(3);

    // The list, from the menu: filters, totals and the export.
    await openNav(page, "Purchases", "List Purchase Return", isDesktop);
    await expect(page).toHaveURL(/\/purchase-returns$/);
    await page.getByRole("searchbox", { name: "Search" }).fill(reference);
    await page.getByRole("button", { name: "Search" }).click();
    const listRows = page.locator("#returns-table tbody tr");
    await expect(listRows).toHaveCount(1);
    await expect(listRows.locator('[data-col="parent"]')).toHaveText(purchaseRef);
    await expect(listRows.locator('[data-col="supplier"]')).toHaveText(s.supplierName);
    await expect(listRows.locator('[data-col="paymentStatus"]')).toHaveText("Partly settled");
    await expect(listRows.locator('[data-col="total"]')).toHaveText("৳45.00");
    await expect(listRows.locator('[data-col="due"]')).toHaveText("৳30.00");
    const sums = page.locator("#returns-grand-total");
    await expect(sums.locator('[data-sum="total"]')).toHaveText("৳45.00");
    await expect(sums.locator('[data-sum="due"]')).toHaveText("৳30.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("list", project), fullPage: true });
    const filters = page.getByRole("region", { name: "Filters" });
    await filters.getByLabel("Payment Status").selectOption("paid");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/payment=paid/);
    await expect(page.getByText("No matching records")).toBeVisible();
    await filters.getByLabel("Payment Status").selectOption("partial");
    await filters.getByLabel("From date").fill("31-02-2026");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("main").getByRole("alert")).toContainText("Check the dates");
    const csv = await page.request.get(
      `/api/v1/purchase-returns/export?q=${encodeURIComponent(reference)}`,
    );
    expect(await csv.text()).toContain(
      `,${reference},${purchaseRef},Main Branch,${s.supplierName},Partial,45.00,30.00,`,
    );

    // The supplier page says what is still owed for returned goods.
    await page.goto(`/suppliers/${s.supplier.id}`);
    await expect(page.locator('[data-total="supplier-return-due"]')).toHaveText("৳30.00");
    await expect(page.locator('[data-total="supplier-due"]')).toHaveText("৳100.00");
    await noPageOverflow(page);
    await page.getByRole("link", { name: "Due from this supplier for returned goods" }).click();
    await expect(page.locator("#returns-table tbody tr")).toHaveCount(1);

    // Add from the list: supplier, then purchase; 15 can still go back.
    await page.getByRole("link", { name: "Add", exact: true }).click();
    await expect(page).toHaveURL(/\/purchase-returns\/new$/);
    await page.getByLabel("Supplier").selectOption({ label: s.supplierName });
    await page.getByRole("button", { name: "Show purchases" }).click();
    const pick = page.locator("#return-purchases-table tbody tr");
    await expect(pick).toHaveCount(1);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("pick", project), fullPage: true });
    await pick.getByRole("link", { name: `Return: ${purchaseRef}` }).click();
    await qty.fill("16");
    await postBtn.click();
    await expect(page.getByText("Enter a whole number from 1 to 15 Pch")).toBeVisible();
    // The other 15 go back: the whole line has returned exactly what it cost.
    await qty.fill("15");
    await expect(total).toHaveText("৳135.00");
    await postBtn.click();
    await confirm.getByRole("button", { name: "Yes, post the return" }).click();
    await expect(page).toHaveURL(/\/purchase-returns\/[0-9a-f-]{36}\?saved=created$/);
    await page.goto(`/purchase-returns/new?purchase=${s.purchase.id}`);
    await expect(page.locator("main")).toContainText("Nothing of this purchase can be returned");
    await expect(postBtn).toHaveCount(0);
  });

  test("cashier cannot read, post or settle purchase returns", async ({ page, baseURL }) => {
    await signIn(page, "cashier");
    const id = "00000000-0000-4000-8000-000000000000";
    const headers = { origin: baseURL!, "idempotency-key": "e2e-cashier-return-0001" };
    expect((await page.request.get("/api/v1/purchase-returns")).status()).toBe(403);
    expect((await page.request.get(`/api/v1/purchase-returns/${id}`)).status()).toBe(403);
    expect((await page.request.get("/api/v1/purchase-returns/export")).status()).toBe(403);
    expect((await page.request.get(`/api/v1/purchases/${id}/returnable`)).status()).toBe(403);
    expect(
      (
        await page.request.post("/api/v1/purchase-returns", {
          data: { purchaseId: id, returnDate: "2026-01-01", lines: [] },
          headers,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(`/api/v1/purchase-returns/${id}/settlements`, {
          data: { kind: "refund", amount: "1", method: "cash", paidOn: "2026-01-01" },
          headers,
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(`/api/v1/purchase-return-settlements/${id}/reverse`, {
          data: { reason: "No reason" },
          headers,
        })
      ).status(),
    ).toBe(403);
    for (const path of ["/purchase-returns", "/purchase-returns/new", `/purchase-returns/${id}`]) {
      await page.goto(path);
      await expect(page.getByRole("link", { name: "Add", exact: true })).toHaveCount(0);
      await expect(page.locator("#returns-table")).toHaveCount(0);
    }
  });
});
