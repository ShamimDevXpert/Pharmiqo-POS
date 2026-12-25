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
const shot = (name: string, project: string) => `qa-artifacts/M05.04/${name}-${project}`;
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
    return (await res.json()) as { id: string; invoiceNo?: string };
  };
}
const mainBranch = async (page: Page) =>
  (
    (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    }
  ).branches.find((b) => b.name === "Main Branch")!;

/**
 * The print dialog cannot be driven in a test browser: every window.print(), in the page or in
 * the hidden frame the POS prints from, is counted in the top page with the address it printed.
 */
async function countPrints(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {
      const top = window.top as unknown as { __prints?: string[] };
      top.__prints = [...(top.__prints ?? []), location.pathname + location.search];
    };
  });
}
const prints = (page: Page) =>
  page.evaluate(() => (window as unknown as { __prints?: string[] }).__prints ?? []);
const receipt = (page: Page) => page.locator("#receipt");
const part = (page: Page, name: string) => page.locator(`#receipt [data-receipt="${name}"]`);
const figure = (page: Page, name: string) => page.locator(`#receipt [data-figure="${name}"]`);
/** Sales listed on the open register's page: a reprint must never add one. */
async function shiftSales(page: Page, registerId: string) {
  await page.goto(`/registers/${registerId}`);
  const sales = page.getByRole("region", { name: "Sales in this shift" });
  await expect(sales).toBeVisible();
  return sales.locator("tbody tr").count();
}

test.describe("receipts (M05.04)", () => {
  test("owner: fixture 1 and fixture 3 on the 80 mm roll and on A4, printed again", async ({
    page,
    baseURL,
    browser,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    const post = api(page, origin);
    await countPrints(page);
    await signIn(page, "owner");
    await closeRegister(page, origin);

    // Fixture 1: lot A 20 (30 days), lot B 30 (90 days), lot X 8 expired, ৳10 each.
    const unit = await post("/api/v1/units", {
      name: `Tube T${n}`,
      shortName: "Tb",
      allowDecimal: false,
    });
    const name = `Rcptvex ${tag}`;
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
    // Fixture 3: a box of 100 pieces sold as cards of 10.
    const piece = await post("/api/v1/units", {
      name: `Bead B${n}`,
      shortName: "Bd",
      allowDecimal: false,
    });
    const strip = await post("/api/v1/units", {
      name: `Strip R${n}`,
      shortName: "Sr",
      allowDecimal: false,
    });
    const packName = `Rcptstrip ${tag}`;
    const packed = await post("/api/v1/products", {
      name: packName,
      barcodeType: "c128",
      unitId: piece.id,
      purchasePrice: "1",
      sellingPrice: "2.50",
      alertQuantity: "0",
      packs: [{ unitId: strip.id, quantity: "10" }],
      barcodes: [],
    });
    const main = await mainBranch(page);
    const lot = (letter: string) => `RC-${n}${letter}`;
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
      `e2e-rcpt-stock-${n}-${Date.now()}`,
    );
    await post(
      `/api/v1/products/${packed.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "100", unitCost: "1", lotNumber: lot("P"), expiryDate: null }],
      },
      `e2e-rcpt-pack-${n}-${Date.now()}`,
    );
    const register = await post("/api/v1/registers", { branchId: main.id, openingCash: "1000" });

    const sale = await post(
      "/api/v1/sales",
      {
        lines: [
          { productId: product.id, quantity: "25", discount: { type: "percent", value: "10" } },
        ],
        payments: [{ method: "cash", amount: "300" }],
      },
      `e2e-rcpt-sale-${n}-${Date.now()}`,
    );
    const view = (await (await page.request.get(`/api/v1/sales/${sale.id}`)).json()) as {
      invoiceNo: string;
    };
    const invoice = view.invoiceNo;
    const packSale = await post(
      "/api/v1/sales",
      {
        lines: [
          { productId: packed.id, unitId: strip.id, quantity: "2" },
          { productId: packed.id, quantity: "3" },
        ],
        payments: [{ method: "card", amount: "57.50" }],
      },
      `e2e-rcpt-pack-sale-${n}-${Date.now()}`,
    );
    expect(await shiftSales(page, register.id)).toBe(2);
    const drawer = (await current(page))!.expectedCash;
    expect(drawer).toBe(100_000 + 22_500);

    // Only a receipt may be framed, and only by this site (the POS prints from a hidden frame).
    const framing = async (path: string) => {
      const h = (await page.request.get(path)).headers();
      return [h["x-frame-options"], h["content-security-policy"]];
    };
    expect(await framing(`/sales/${sale.id}/receipt?paper=80mm`)).toEqual([
      "SAMEORIGIN",
      "frame-ancestors 'self'",
    ]);
    expect(await framing(`/sales/${sale.id}`)).toEqual(["DENY", undefined]);
    expect(await framing("/pos")).toEqual(["DENY", undefined]);

    // From the sale to its receipt on the roll.
    await page.goto(`/sales/${sale.id}`);
    await page.getByRole("link", { name: "Print receipt" }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/${sale.id}/receipt\\?paper=80mm$`));
    await expect(page.getByRole("heading", { level: 1, name: `Receipt ${invoice}` })).toBeVisible();
    await expect(page.getByRole("link", { name: "80 mm roll" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(receipt(page)).toHaveAttribute("data-paper", "80mm");
    await expect(part(page, "business")).toHaveText("Nirvana Demo Pharmacy");
    await expect(part(page, "businessBn")).toHaveText("নির্বাণ ডেমো ফার্মেসি");
    await expect(part(page, "businessBn")).toHaveAttribute("lang", "bn");
    await expect(part(page, "branch")).toHaveText("Main Branch · প্রধান শাখা");
    await expect(receipt(page)).toContainText("House 1, Road 1, Demo Area, Dhaka");
    await expect(part(page, "invoice")).toHaveText(invoice);
    await expect(part(page, "date")).toContainText(dhaka(0).shown);
    await expect(part(page, "customer")).toHaveText("Walk-in Customer");
    const line = page.locator('#receipt [data-line="1"]');
    await expect(line).toContainText(`1. ${name}`);
    await expect(line.locator('[data-receipt="qty"]')).toHaveText(`25 Tube T${n} × ৳10.00`);
    await expect(line).toContainText("৳250.00");
    await expect(line).toContainText("Discount 10%");
    await expect(line).toContainText("- ৳25.00");
    // First to expire first: lot A, then lot B; the expired lot is never on a receipt.
    await expect(line.locator('[data-receipt="lot"]')).toHaveText([
      `Lot ${lot("A")}, exp. ${dhaka(30).shown} (20)`,
      `Lot ${lot("B")}, exp. ${dhaka(90).shown} (5)`,
    ]);
    await expect(receipt(page)).not.toContainText(lot("X"));
    await expect(figure(page, "gross")).toHaveText("৳250.00");
    await expect(figure(page, "discount")).toHaveText("- ৳25.00");
    await expect(figure(page, "total")).toHaveText("৳225.00");
    // The customer handed over ৳300 and got ৳75 back.
    await expect(figure(page, "payment")).toHaveText("৳300.00");
    await expect(receipt(page)).toContainText("Paid by Cash");
    await expect(figure(page, "change")).toHaveText("৳75.00");
    await expect(figure(page, "due")).toHaveCount(0);
    await expect(part(page, "words")).toHaveText("In words: Two Hundred Twenty-Five Taka Only");
    await expect(receipt(page)).toContainText("Powered by Quantovest");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `${shot("01-receipt-80mm", project)}.png`, fullPage: true });

    // Print shows the receipt alone, the width of the roll.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("heading", { level: 1, name: `Receipt ${invoice}` })).toBeHidden();
    await expect(page.locator("footer.app-footer")).toBeHidden();
    await expect(receipt(page)).toBeVisible();
    const width = await receipt(page).evaluate((el) => el.getBoundingClientRect().width);
    // 72 mm at 96 px to the inch.
    expect(Math.round(width)).toBe(Math.round((72 / 25.4) * 96));
    await page.screenshot({ path: `${shot("02-receipt-80mm-print", project)}.png` });
    if (project === "desktop-1366") {
      await page.pdf({
        path: `${shot("03-receipt-80mm", project)}.pdf`,
        width: "80mm",
        height: "200mm",
        preferCSSPageSize: true,
        printBackground: true,
      });
    }
    await page.emulateMedia({ media: "screen" });

    // Print, then print again: the same receipt both times, and no new sale.
    await page.getByRole("button", { name: "Print", exact: true }).click();
    await page.getByRole("button", { name: "Print", exact: true }).click();
    expect(await prints(page)).toEqual(
      [`/sales/${sale.id}/receipt`, `/sales/${sale.id}/receipt`].map((p) => `${p}?paper=80mm`),
    );

    // The same sale on A4.
    await page.getByRole("link", { name: "A4" }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/${sale.id}/receipt\\?paper=a4$`));
    await expect(receipt(page)).toHaveAttribute("data-paper", "a4");
    await expect(part(page, "invoice")).toHaveText(invoice);
    await expect(figure(page, "total")).toHaveText("৳225.00");
    await expect(figure(page, "change")).toHaveText("৳75.00");
    await expect(part(page, "words")).toHaveText("In words: Two Hundred Twenty-Five Taka Only");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `${shot("04-receipt-a4", project)}.png`, fullPage: true });
    if (project === "desktop-1366") {
      await page.emulateMedia({ media: "print" });
      await page.pdf({ path: `${shot("05-receipt-a4", project)}.pdf`, preferCSSPageSize: true });
      await page.emulateMedia({ media: "screen" });
    }

    // Fixture 3: two strips of ten at the strip's price, three loose at the piece's price.
    await page.goto(`/sales/${packSale.id}/receipt?paper=80mm`);
    const strips = page.locator('#receipt [data-line="1"]');
    await expect(strips.locator('[data-receipt="qty"]')).toHaveText(`2 Strip R${n} (10) × ৳25.00`);
    await expect(strips).toContainText("৳50.00");
    await expect(strips.locator('[data-receipt="lot"]')).toHaveText(`Lot ${lot("P")}, no expiry`);
    await expect(page.locator('#receipt [data-line="2"] [data-receipt="qty"]')).toHaveText(
      `3 Bead B${n} × ৳2.50`,
    );
    await expect(figure(page, "gross")).toHaveText("৳57.50");
    await expect(receipt(page)).toContainText("Subtotal (5 items)");
    await expect(figure(page, "discount")).toHaveCount(0);
    await expect(figure(page, "payment")).toHaveText("৳57.50");
    await expect(receipt(page)).toContainText("Paid by Card");
    await expect(figure(page, "change")).toHaveCount(0);
    await expect(part(page, "words")).toHaveText(
      "In words: Fifty-Seven Taka and Fifty Poisha Only",
    );
    await page.screenshot({ path: `${shot("06-receipt-pack", project)}.png`, fullPage: true });
    // The staff view says what one strip costs.
    await page.goto(`/sales/${packSale.id}`);
    await expect(page.locator("#sale-lines tbody tr").first()).toContainText(
      `৳25.00 per Strip R${n}`,
    );

    // Printing changed nothing: still two sales, and the same cash in the drawer.
    expect(await shiftSales(page, register.id)).toBe(2);
    expect((await current(page))!.expectedCash).toBe(drawer);

    // Another cashier gets no receipt for this sale; a user without access to sales sees none.
    const other = await signedIn(browser, "cashier");
    await other.page.goto(`/sales/${sale.id}/receipt?paper=80mm`);
    await expect(other.page.getByRole("heading", { name: "Sale not found" })).toBeVisible();
    await expect(other.page.locator("#receipt")).toHaveCount(0);
    await other.context.close();
    const none = await signedIn(browser, "noaccess");
    await none.page.goto(`/sales/${sale.id}/receipt?paper=a4`);
    await expect(none.page.locator("#receipt")).toHaveCount(0);
    await expect(none.page.getByText(invoice)).toHaveCount(0);
    await none.context.close();
    // An unknown paper falls back to the roll; an unknown sale says so.
    await page.goto(`/sales/${sale.id}/receipt?paper=letter`);
    await expect(receipt(page)).toHaveAttribute("data-paper", "80mm");
    await page.goto("/sales/not-an-id/receipt");
    await expect(page.getByRole("heading", { name: "Sale not found" })).toBeVisible();

    await closeRegister(page, origin);
  });

  test("cashier: print from the POS, lose the page, print the last receipt again", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    page.on("dialog", (d) => void d.accept());
    await countPrints(page);
    await signIn(page, "owner");
    const post = api(page, origin);
    const unit = await post("/api/v1/units", {
      name: `Flask F${n}`,
      shortName: "Fk",
      allowDecimal: false,
    });
    const name = `Rcptpos ${tag}`;
    const barcode = `RCPTPOS-${n}-BC`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "4",
      sellingPrice: "12",
      alertQuantity: "0",
      packs: [],
      barcodes: [barcode],
    });
    const main = await mainBranch(page);
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "10", unitCost: "4", lotNumber: `RP-${n}`, expiryDate: null }],
      },
      `e2e-rcpt-pos-stock-${n}-${Date.now()}`,
    );
    await page.context().clearCookies();

    await signIn(page, "cashier");
    await closeRegister(page, origin);
    const register = await api(page, origin)("/api/v1/registers", {
      branchId: main.id,
      openingCash: "500",
    });
    await page.goto("/pos");
    // No sale yet in this tab: nothing to print again.
    await expect(page.locator("#pos-print-last")).toHaveCount(0);
    const search = page.getByRole("combobox", { name: "Product search" });
    await search.focus();
    await page.keyboard.type(barcode);
    await page.keyboard.press("Enter");
    await page.keyboard.type(barcode);
    await page.keyboard.press("Enter");
    await expect(page.locator("#pos-payable")).toHaveText("৳24.00");
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    const dialog = page.locator("#pos-payment");
    await dialog.getByRole("textbox", { name: "Amount (৳)" }).fill("50");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    const doneTitle = page.getByRole("status").filter({ hasText: /^Sale INV\d{4}\/\d{4} saved$/ });
    await expect(doneTitle).toBeVisible();
    const invoice = /INV\d{4}\/\d{4}/.exec((await doneTitle.textContent())!)![0];
    await expect(page.locator('#pos-done [data-figure="received"]')).toHaveText("৳50.00");
    await expect(page.locator('#pos-done [data-figure="paid"]')).toHaveText("৳24.00");
    await expect(page.locator('#pos-done [data-figure="change"]')).toHaveText("৳26.00");

    // The receipt button has the focus: one key press prints it.
    const print = page.getByRole("button", { name: "Print receipt" });
    await expect(print).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText(`Sending ${invoice} to the printer…`)).toBeVisible();
    await expect.poll(() => prints(page)).toHaveLength(1);
    const [first] = await prints(page);
    expect(first).toMatch(/^\/sales\/[0-9a-f-]{36}\/receipt\?paper=80mm&autoprint=1$/);
    const saleId = /\/sales\/([0-9a-f-]{36})\//.exec(first!)![1]!;
    const frame = page.frameLocator("#pos-print-frame");
    await expect(frame.locator('[data-receipt="invoice"]')).toHaveText(invoice);
    await expect(frame.locator('[data-figure="payment"]')).toHaveText("৳50.00");
    await expect(frame.locator('[data-figure="change"]')).toHaveText("৳26.00");
    // The hidden frame is not something to tab into or read out.
    await expect(page.locator("#pos-print-frame")).toHaveAttribute("aria-hidden", "true");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `${shot("07-pos-printed", project)}.png`, fullPage: true });

    // A4 from the same panel prints the same sale.
    await page.getByRole("button", { name: "Print A4" }).click();
    await expect.poll(() => prints(page)).toHaveLength(2);
    expect((await prints(page))[1]).toBe(`/sales/${saleId}/receipt?paper=a4&autoprint=1`);

    // The printer jammed and the page was reloaded: the last sale can still be printed.
    await page.reload();
    await expect(page.getByText(`Last sale ${invoice}`)).toBeVisible();
    await page.locator("#pos-print-last").click();
    await expect(page.locator("#pos-message")).toHaveText(`Sending ${invoice} to the printer…`);
    await expect.poll(() => prints(page)).toHaveLength(1);
    expect((await prints(page))[0]).toBe(`/sales/${saleId}/receipt?paper=80mm&autoprint=1`);
    await expect(frame.locator('[data-receipt="invoice"]')).toHaveText(invoice);
    await page.screenshot({ path: `${shot("08-pos-print-last", project)}.png`, fullPage: true });

    // Three prints, one sale: the drawer holds 500 + 24 and the shift lists one sale.
    expect((await current(page))!.expectedCash).toBe(52_400);
    expect(await shiftSales(page, register.id)).toBe(1);
    await closeRegister(page, origin);
  });
});
