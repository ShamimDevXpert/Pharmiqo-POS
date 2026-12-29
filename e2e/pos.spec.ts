import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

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
const shot = (name: string, project: string) => `qa-artifacts/M05.03/${name}-${project}.png`;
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
    return (await res.json()) as { id: string };
  };
}
const mainBranch = async (page: Page) =>
  (
    (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    }
  ).branches.find((b) => b.name === "Main Branch")!;

const search = (page: Page) => page.getByRole("combobox", { name: "Product search" });
const cartLine = (page: Page, name: string) => page.locator(`#pos-cart tr[data-line="${name}"]`);
const totals = (page: Page, figure: string) =>
  page.locator(`#pos-totals [data-figure="${figure}"]`);
const paying = (page: Page, figure: string) =>
  page.locator(`#pos-payment-summary [data-figure="${figure}"]`);
const done = (page: Page, figure: string) => page.locator(`#pos-done [data-figure="${figure}"]`);
/** Types the way a scanner does: the code without pauses, then Enter. */
async function scan(page: Page, code: string) {
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
}

test.describe("the POS screen (M05.03)", () => {
  test("owner: scan, fixture 1 through the screen, lost answer, credit sale and cancel", async ({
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
    // Leaving the page with a cart asks first: the tests agree to leave.
    page.on("dialog", (d) => void d.accept());
    await signIn(page, "owner");
    await closeRegister(page, origin);

    // Without an open register there is nothing to sell from.
    await openNav(page, "Sell", "POS", isDesktop);
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.locator("#pos-no-register")).toHaveText(
      "Open your cash register to start selling.",
    );
    await expect(page.getByRole("link", { name: "Open the register" })).toHaveAttribute(
      "href",
      "/registers/current",
    );
    await noSeriousA11y(page);

    // Fixture 1: lot A 20 (30 days), lot B 30 (90 days), lot X 8 expired, ৳10 each.
    const unit = await post("/api/v1/units", {
      name: `Vial V${n}`,
      shortName: "Vl",
      allowDecimal: false,
    });
    const name = `Posvex ${tag}`;
    const barcode = `POSVEX-${n}-BC`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "6",
      sellingPrice: "10",
      alertQuantity: "0",
      packs: [],
      barcodes: [barcode],
    });
    const emptyName = `Posnil ${tag}`;
    await post("/api/v1/products", {
      name: emptyName,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "1",
      sellingPrice: "3",
      alertQuantity: "0",
      packs: [],
      barcodes: [`POSNIL-${n}-BC`],
    });
    const main = await mainBranch(page);
    const lot = (letter: string) => `PV-${n}${letter}`;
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
      `e2e-pos-stock-${n}-${Date.now()}`,
    );
    const group = await post("/api/v1/customer-groups", {
      name: `Posgroup ${tag}`,
      discountPercent: "5",
    });
    const buyer = `Posbuyer ${tag}`;
    await post("/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName: "Posbuyer",
      lastName: tag,
      mobile: "01712345678",
      customerGroupId: group.id,
      creditLimit: "1000",
    });
    const agent = `Posagent ${tag}`;
    await post("/api/v1/agents", { firstName: "Posagent", lastName: tag, commissionPercent: "2" });
    await post("/api/v1/registers", { branchId: main.id, openingCash: "1000" });

    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "POS" })).toBeVisible();
    await expect(page.getByText("Selling at Main Branch")).toBeVisible();
    await expect(
      page.getByText("The cart is empty. Search, scan or pick a product."),
    ).toBeVisible();
    await expect(page.locator("#pos-payable")).toHaveText("৳0.00");
    for (const button of ["Cash", "Card", "Credit Sale", "Multiple Pay", "Cancel sale"]) {
      await expect(page.locator("#pos-bar").getByRole("button", { name: button })).toBeDisabled();
    }
    // The scanner's field has the focus without a click.
    await expect(search(page)).toBeFocused();

    // A scanned code adds the product; the same code again adds one more to the same line.
    await scan(page, barcode);
    await expect(page.locator("#pos-message")).toHaveText(`${name} added, quantity 1.`);
    await expect(search(page)).toHaveValue("");
    await expect(search(page)).toBeFocused();
    await scan(page, barcode);
    await expect(page.locator("#pos-message")).toHaveText(`${name} added, quantity 2.`);
    const line = cartLine(page, name);
    await expect(line).toHaveCount(1);
    const quantity = line.getByRole("textbox", { name: `Quantity of ${name}` });
    await expect(quantity).toHaveValue("2");
    await expect(line).toContainText(`Next expiry ${dhaka(30).shown}`);
    await expect(page.locator("#pos-payable")).toHaveText("৳20.00");
    // Two codes one after the other, as fast as a scanner sends them: both count.
    await page.keyboard.type(barcode);
    await page.keyboard.press("Enter");
    await page.keyboard.type(barcode);
    await page.keyboard.press("Enter");
    await expect(quantity).toHaveValue("4");

    // An unknown code and a product without stock say so and add nothing.
    await scan(page, `NOPE-${n}-000`);
    await expect(page.locator("#pos-message")).toHaveText(`No product matches "NOPE-${n}-000".`);
    await scan(page, `POSNIL-${n}-BC`);
    await expect(page.locator("#pos-message")).toHaveText(
      `${emptyName} has no stock that can be sold here.`,
    );
    await expect(page.locator("#pos-cart tbody tr")).toHaveCount(1);
    await expect(quantity).toHaveValue("4");

    // Typing a name lists the matches; a click adds one more.
    await search(page).fill("Posvex");
    const option = page.getByRole("listbox", { name: "Matching products" }).getByRole("option", {
      name: new RegExp(`^${name}`),
    });
    await expect(option).toContainText("50 in stock");
    await option.click();
    await expect(quantity).toHaveValue("5");
    await expect(search(page)).toBeFocused();
    // The − and + buttons.
    await line.getByRole("button", { name: `One more of ${name}` }).click();
    await expect(quantity).toHaveValue("6");
    await line.getByRole("button", { name: `One less of ${name}` }).click();
    await expect(quantity).toHaveValue("5");

    // More than can be sold is marked; the 8 expired units do not count.
    await quantity.fill("51");
    await expect(line).toContainText(`Only 50 Vial V${n} can be sold here.`);
    // A quantity that is not a number stops the payment.
    await quantity.fill("0");
    await expect(line).toContainText("Enter a whole number of 1 or more");
    await expect(page.locator("#pos-payable")).toHaveText("—");
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    await expect(page.locator("#pos-refusal")).toHaveText(
      "Correct the marked fields before taking the payment.",
    );
    await expect(page.locator("#pos-payment")).toHaveCount(0);

    // Fixture 1: 25 at ৳10.00 with 10 % off the line.
    await quantity.fill("25");
    await line.getByRole("combobox", { name: `Discount type for ${name}` }).selectOption("percent");
    await line.getByRole("textbox", { name: `Discount for ${name}` }).fill("10");
    await expect(line.locator('[data-figure="lineTotal"]')).toHaveText("৳225.00");
    await expect(totals(page, "items")).toHaveText("25");
    await expect(totals(page, "subtotal")).toHaveText("৳225.00");
    await expect(page.locator("#pos-payable")).toHaveText("৳225.00");
    await page.getByRole("combobox", { name: "Commission agent" }).selectOption({ label: agent });
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("01-cart", project), fullPage: true });
    // The pay buttons stay in view without scrolling.
    await expect(
      page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }),
    ).toBeInViewport();

    // A reload keeps the cart.
    await page.reload();
    await expect(
      cartLine(page, name).getByRole("textbox", { name: `Quantity of ${name}` }),
    ).toHaveValue("25");
    await expect(page.locator("#pos-payable")).toHaveText("৳225.00");
    await expect(page.getByRole("combobox", { name: "Commission agent" })).toHaveValue(/.+/);

    // Cash opens the payment with the amount filled in; the customer hands over ৳300.
    const before = (await current(page))!.expectedCash;
    expect(before).toBe(100_000);
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    const dialog = page.locator("#pos-payment");
    await expect(dialog).toBeVisible();
    const amount = dialog.getByRole("textbox", { name: "Amount (৳)" });
    await expect(amount).toBeFocused();
    await expect(amount).toHaveValue("225.00");
    await expect(paying(page, "items")).toHaveText("25");
    await expect(paying(page, "payable")).toHaveText("৳225.00");
    await amount.fill("300");
    await expect(paying(page, "paying")).toHaveText("৳300.00");
    await expect(paying(page, "change")).toHaveText("৳75.00");
    await expect(paying(page, "balance")).toHaveText("৳0.00");
    await noSeriousA11y(page);
    await page.screenshot({ path: shot("02-payment", project) });

    // A barcode scanned while the dialog is open posts nothing and changes nothing.
    let posted = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/v1/sales")) posted += 1;
    });
    await scan(page, barcode);
    await expect(amount).toHaveValue("300");
    await dialog.getByRole("textbox", { name: "Reference" }).focus();
    await scan(page, barcode);
    await expect(dialog.getByRole("textbox", { name: "Reference" })).toHaveValue("");
    // Enter on the button itself does not post either.
    await dialog.getByRole("button", { name: "Finalize payment" }).focus();
    await page.keyboard.press("Enter");
    await scan(page, barcode);
    await expect(dialog).toBeVisible();
    expect(posted).toBe(0);
    expect((await current(page))!.expectedCash).toBe(before);

    // A slow connection and a double click: one sale.
    await page.route(
      "**/api/v1/sales",
      async (route) => {
        await new Promise((r) => setTimeout(r, 1200));
        await route.continue();
      },
      { times: 1 },
    );
    await dialog.getByRole("button", { name: "Finalize payment" }).dblclick();
    await expect(dialog.getByRole("button", { name: "Saving the sale…" })).toBeDisabled();
    await expect(
      page.getByRole("status").filter({ hasText: /^Sale INV\d{4}\/\d{4} saved$/ }),
    ).toBeVisible();
    expect(posted).toBe(1);
    await expect(done(page, "total")).toHaveText("৳225.00");
    await expect(done(page, "received")).toHaveText("৳300.00");
    await expect(done(page, "paid")).toHaveText("৳225.00");
    await expect(done(page, "change")).toHaveText("৳75.00");
    await expect(page.locator("#pos-done")).not.toContainText("Due");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("03-saved", project), fullPage: true });
    expect((await current(page))!.expectedCash).toBe(before + 22_500);

    // The sale itself: first to expire first, the expired lot untouched, the agent kept.
    await page.getByRole("link", { name: "View the sale" }).click();
    await expect(page).toHaveURL(/\/sales\/[0-9a-f-]{36}$/);
    const row = page.locator("#sale-lines tbody tr");
    await expect(row).toContainText(`20 from ${lot("A")}`);
    await expect(row).toContainText(`5 from ${lot("B")}`);
    await expect(row).not.toContainText(lot("X"));
    const sold = (figure: string) => page.locator(`#sale-totals [data-figure="${figure}"]`);
    await expect(sold("total")).toHaveText("৳225.00");
    await expect(sold("cashTendered")).toHaveText("৳300.00");
    await expect(sold("change")).toHaveText("৳75.00");
    await expect(page.getByText(`${agent} (2%)`)).toBeVisible();
    const stock = (await (
      await page.request.get(`/api/v1/products/${product.id}/stock`)
    ).json()) as { batches: { lotNumber: string; quantity: number }[] };
    expect(Object.fromEntries(stock.batches.map((b) => [b.lotNumber, b.quantity]))).toMatchObject({
      [lot("B")]: 25,
      [lot("X")]: 8,
    });
    expect(stock.batches.find((b) => b.lotNumber === lot("A"))?.quantity ?? 0).toBe(0);

    // The next sale starts empty, with the Walk-in Customer.
    await page.goto("/pos");
    await expect(
      page.getByText("The cart is empty. Search, scan or pick a product."),
    ).toBeVisible();
    await expect(page.locator("#pos-customer")).toHaveText("Walk-in Customer");

    // The answer is lost on the way back: the sale is saved, the screen cannot know.
    await search(page).focus();
    await scan(page, barcode);
    await expect(page.locator("#pos-message")).toHaveText(`${name} added, quantity 1.`);
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Amount (৳)" })).toHaveValue("10.00");
    await page.route(
      "**/api/v1/sales",
      async (route) => {
        await route.fetch();
        await route.abort("connectionreset");
      },
      { times: 1 },
    );
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    const unknown = page.getByRole("dialog", { name: "The sale is not confirmed" });
    await expect(unknown).toBeVisible();
    await expect(unknown).toContainText("Do not hand over the goods and do not enter it again.");
    await noSeriousA11y(page);
    await page.screenshot({ path: shot("04-not-confirmed", project) });
    expect((await current(page))!.expectedCash).toBe(before + 23_500);
    // Escape does not put the question away, and neither does a reload.
    await page.keyboard.press("Escape");
    await expect(unknown).toBeVisible();
    await page.reload();
    await expect(unknown).toBeVisible();
    // Asking again finds the sale that was saved: no second one.
    await unknown.getByRole("button", { name: "Check again" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: /^Sale INV\d{4}\/\d{4} saved$/ }),
    ).toBeVisible();
    await expect(done(page, "total")).toHaveText("৳10.00");
    expect((await current(page))!.expectedCash).toBe(before + 23_500);
    expect(posted).toBe(3);
    await page.getByRole("button", { name: "New sale" }).click();
    await expect(search(page)).toBeFocused();

    // A credit sale needs a named customer.
    await scan(page, barcode);
    await scan(page, barcode);
    await expect(page.locator("#pos-payable")).toHaveText("৳20.00");
    await page.locator("#pos-bar").getByRole("button", { name: "Credit Sale" }).click();
    await expect(dialog.locator("#pos-payment-none")).toBeVisible();
    await expect(paying(page, "balance")).toHaveText("৳20.00");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(dialog.locator("#pos-payment-error")).toHaveText(
      "The sale is not fully paid. Choose a customer for a credit sale.",
    );
    expect(posted).toBe(3);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // The customer, with their group's discount on offer.
    await page.getByRole("button", { name: "Change customer: Walk-in Customer" }).click();
    const customers = page.getByRole("combobox", { name: "Search customer by name, ID or mobile" });
    await customers.fill(`Posbuyer ${tag}`);
    await page
      .getByRole("listbox", { name: "Customer" })
      .getByRole("option", { name: buyer })
      .click();
    await expect(page.locator("#pos-customer")).toHaveText(buyer);
    await expect(page.locator("#pos-customer-facts")).toContainText("5% group discount");
    await expect(page.locator("#pos-customer-facts")).toContainText("Credit limit ৳1,000.00");
    await page.getByRole("button", { name: "Apply group discount 5%" }).click();
    await expect(totals(page, "discount")).toHaveText("- ৳1.00");
    await expect(page.locator("#pos-payable")).toHaveText("৳19.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("05-customer", project), fullPage: true });
    await page.locator("#pos-bar").getByRole("button", { name: "Credit Sale" }).click();
    await dialog.getByRole("textbox", { name: "Sell note" }).fill("Pays on Friday");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(done(page, "total")).toHaveText("৳19.00");
    await expect(done(page, "paid")).toHaveText("৳0.00");
    await expect(done(page, "due")).toHaveText("৳19.00");
    expect((await current(page))!.expectedCash).toBe(before + 23_500);
    await page.getByRole("button", { name: "New sale" }).click();

    // What they owe is shown the next time they are chosen.
    await page.getByRole("button", { name: "Change customer: Walk-in Customer" }).click();
    await customers.fill(`Posbuyer ${tag}`);
    await page
      .getByRole("listbox", { name: "Customer" })
      .getByRole("option", { name: buyer })
      .click();
    await expect(page.locator("#pos-customer-facts")).toContainText("Owes ৳19.00");

    // Several payments: part by card, the rest in cash.
    await search(page).focus();
    await scan(page, barcode);
    await page.locator("#pos-bar").getByRole("button", { name: "Multiple Pay" }).click();
    await dialog.getByRole("textbox", { name: "Amount (৳)" }).fill("4");
    await dialog.getByRole("button", { name: "Add payment row" }).click();
    const second = dialog.locator('fieldset[data-payment="2"]');
    await expect(second.getByRole("textbox", { name: "Amount (৳)" })).toHaveValue("6.00");
    await second.getByRole("combobox", { name: "Payment method" }).selectOption("bkash");
    await second.getByRole("textbox", { name: "Reference" }).fill("TX-77");
    await expect(paying(page, "paying")).toHaveText("৳10.00");
    await expect(paying(page, "balance")).toHaveText("৳0.00");
    await page.screenshot({ path: shot("06-multiple", project) });
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(done(page, "paid")).toHaveText("৳10.00");
    expect((await current(page))!.expectedCash).toBe(before + 23_900);
    await page.getByRole("button", { name: "New sale" }).click();

    // Cancel sale asks first.
    await scan(page, barcode);
    await expect(page.locator("#pos-cart tbody tr")).toHaveCount(1);
    await page.locator("#pos-bar").getByRole("button", { name: "Cancel sale" }).click();
    const cancel = page.getByRole("dialog", { name: "Cancel this sale?" });
    await cancel.getByRole("button", { name: "Keep the cart" }).click();
    await expect(page.locator("#pos-cart tbody tr")).toHaveCount(1);
    await page.locator("#pos-bar").getByRole("button", { name: "Cancel sale" }).click();
    await cancel.getByRole("button", { name: "Empty the cart" }).click();
    await expect(
      page.getByText("The cart is empty. Search, scan or pick a product."),
    ).toBeVisible();
    await expect(page.locator("#pos-customer")).toHaveText("Walk-in Customer");
    await page.reload();
    await expect(
      page.getByText("The cart is empty. Search, scan or pick a product."),
    ).toBeVisible();

    // Keyboard: F2 returns to the search field, F9 opens the payment.
    await scan(page, barcode);
    await expect(page.locator("#pos-cart tbody tr")).toHaveCount(1);
    await page.getByRole("combobox", { name: "Commission agent" }).focus();
    await page.keyboard.press("F2");
    await expect(search(page)).toBeFocused();
    await page.keyboard.press("F9");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.locator("#pos-bar").getByRole("button", { name: "Cancel sale" }).click();
    await cancel.getByRole("button", { name: "Empty the cart" }).click();

    await closeRegister(page, origin);
  });

  test("owner: the price or the stock changes under an open cart", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    const post = api(page, origin);
    page.on("dialog", (d) => void d.accept());
    await signIn(page, "owner");
    await closeRegister(page, origin);
    const unit = await post("/api/v1/units", {
      name: `Ampoule A${n}`,
      shortName: "Am",
      allowDecimal: false,
    });
    const name = `Posmove ${tag}`;
    const barcode = `POSMOVE-${n}-BC`;
    const input = {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "6",
      sellingPrice: "10",
      alertQuantity: "0",
      packs: [],
      barcodes: [barcode],
    };
    const product = await post("/api/v1/products", input);
    const main = await mainBranch(page);
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "5", unitCost: "6", lotNumber: `PM-${n}`, expiryDate: dhaka(200).iso }],
      },
      `e2e-pos-move-${n}-${Date.now()}`,
    );
    await post("/api/v1/registers", { branchId: main.id, openingCash: "1000" });
    const before = (await current(page))!.expectedCash;

    await page.goto("/pos");
    await search(page).focus();
    await scan(page, barcode);
    const line = cartLine(page, name);
    const quantity = line.getByRole("textbox", { name: `Quantity of ${name}` });
    await quantity.fill("4");
    await expect(page.locator("#pos-payable")).toHaveText("৳40.00");

    // Meanwhile the price goes up to ৳12.00. The customer was told ৳40.00.
    const saved = (await (await page.request.get(`/api/v1/products/${product.id}`)).json()) as {
      updatedAt: string;
    };
    const patched = await page.request.patch(`/api/v1/products/${product.id}`, {
      data: { ...input, sellingPrice: "12", expectedUpdatedAt: saved.updatedAt },
      headers: { origin },
    });
    expect(patched.status(), await patched.text()).toBe(200);
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    const dialog = page.locator("#pos-payment");
    await dialog.getByRole("textbox", { name: "Amount (৳)" }).fill("100");
    await expect(paying(page, "change")).toHaveText("৳60.00");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    // Nothing is sold at a total the cashier did not see: back to the cart, at the new price.
    await expect(page.locator("#pos-refusal")).toContainText(
      "The sale was not saved. The total is now ৳48.00, not ৳40.00: a price, the tax or the rounding has changed.",
    );
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("#pos-payable")).toHaveText("৳48.00");
    await expect(line.locator('[data-figure="lineTotal"]')).toHaveText("৳48.00");
    expect((await current(page))!.expectedCash).toBe(before);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("09-price-changed", project), fullPage: true });

    // Meanwhile two of the five are sold elsewhere: four are no longer there.
    await post(
      "/api/v1/sales",
      {
        lines: [{ productId: product.id, quantity: "2" }],
        payments: [{ method: "cash", amount: "24" }],
      },
      `e2e-pos-move-sale-${n}-${Date.now()}`,
    );
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Amount (৳)" })).toHaveValue("48.00");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(line).toContainText(`Only 3 Ampoule A${n} of ${name} can be sold`);
    await expect(line).toContainText(`Only 3 Ampoule A${n} can be sold here.`);
    await expect(quantity).toHaveValue("4");
    await expect(page.locator("#pos-refusal")).toContainText("The sale was not saved.");
    expect((await current(page))!.expectedCash).toBe(before + 2_400);
    await page.screenshot({ path: shot("10-stock-changed", project), fullPage: true });

    // Three can be sold.
    await quantity.fill("3");
    await expect(page.locator("#pos-refusal")).toHaveCount(0);
    await page.locator("#pos-bar").getByRole("button", { name: "Cash", exact: true }).click();
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(done(page, "total")).toHaveText("৳36.00");
    expect((await current(page))!.expectedCash).toBe(before + 6_000);

    await page.getByRole("button", { name: "New sale" }).click();
    await closeRegister(page, origin);
  });

  test("cashier: no price or discount controls; a pack unit; the working branch notice", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    page.on("dialog", (d) => void d.accept());

    // The owner prepares a product sold by the piece and by the card of ten.
    await signIn(page, "owner");
    const post = api(page, origin);
    const piece = await post("/api/v1/units", {
      name: `Lozenge L${n}`,
      shortName: "Lz",
      allowDecimal: false,
    });
    const card = await post("/api/v1/units", {
      name: `Card C${n}`,
      shortName: "Cd",
      allowDecimal: false,
    });
    const name = `Poscard ${tag}`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: piece.id,
      purchasePrice: "1",
      sellingPrice: "2.50",
      alertQuantity: "0",
      packs: [{ unitId: card.id, quantity: "10" }],
      barcodes: [`POSCARD-${n}-BC`],
    });
    const main = await mainBranch(page);
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "100", unitCost: "1", lotNumber: `PC-${n}`, expiryDate: null }],
      },
      `e2e-pos-card-${n}-${Date.now()}`,
    );
    const group = await post("/api/v1/customer-groups", {
      name: `Poscardgroup ${tag}`,
      discountPercent: "4",
    });
    await post("/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName: "Poscardbuyer",
      lastName: tag,
      mobile: "01712345678",
      customerGroupId: group.id,
    });
    await page.context().clearCookies();

    await signIn(page, "cashier");
    await closeRegister(page, origin);
    await api(page, origin)("/api/v1/registers", { branchId: main.id, openingCash: "500" });
    await page.goto("/pos");
    await search(page).focus();
    await scan(page, `POSCARD-${n}-BC`);
    const line = cartLine(page, name);
    await expect(line).toHaveCount(1);
    // Price and discounts need their permissions: the cashier has no field to type them in.
    await expect(line.getByRole("textbox", { name: `Unit price of ${name}` })).toHaveCount(0);
    await expect(line.getByRole("combobox", { name: `Discount type for ${name}` })).toHaveCount(0);
    await expect(
      page.getByRole("combobox", { name: "Type of the discount on the sale" }),
    ).toHaveCount(0);
    await expect(line).toContainText("2.50");
    await expect(page.getByRole("button", { name: /Apply group discount/ })).toHaveCount(0);

    // Two cards of ten and three loose.
    await line.getByRole("combobox", { name: `Unit of ${name}` }).selectOption({
      label: `Card C${n} (10)`,
    });
    await line.getByRole("textbox", { name: `Quantity of ${name}` }).fill("2");
    await expect(line.locator('[data-figure="lineTotal"]')).toHaveText("৳50.00");
    await search(page).focus();
    await scan(page, `POSCARD-${n}-BC`);
    await scan(page, `POSCARD-${n}-BC`);
    await scan(page, `POSCARD-${n}-BC`);
    await expect(page.locator("#pos-cart tbody tr")).toHaveCount(2);
    await expect(page.locator("#pos-payable")).toHaveText("৳57.50");
    await expect(totals(page, "items")).toHaveText("5");

    // The group's discount is the one discount a cashier can give, by its own button.
    await page.getByRole("button", { name: "Change customer: Walk-in Customer" }).click();
    await page
      .getByRole("combobox", { name: "Search customer by name, ID or mobile" })
      .fill(`Poscardbuyer ${tag}`);
    await page
      .getByRole("listbox", { name: "Customer" })
      .getByRole("option", { name: `Poscardbuyer ${tag}` })
      .click();
    await page.getByRole("button", { name: "Apply group discount 4%" }).click();
    await expect(page.getByText("Group discount 4%", { exact: true })).toBeVisible();
    await expect(totals(page, "discount")).toHaveText("- ৳2.30");
    await expect(page.locator("#pos-payable")).toHaveText("৳55.20");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("07-cashier", project), fullPage: true });
    // Back to the Walk-in Customer: the group's discount goes with its customer.
    await page.getByRole("button", { name: "Back to Walk-in Customer" }).click();
    await expect(page.locator("#pos-payable")).toHaveText("৳57.50");

    await page.locator("#pos-bar").getByRole("button", { name: "Card", exact: true }).click();
    const dialog = page.locator("#pos-payment");
    await expect(dialog.getByRole("combobox", { name: "Payment method" })).toHaveValue("card");
    await expect(dialog.getByRole("textbox", { name: "Amount (৳)" })).toHaveValue("57.50");
    // A card cannot pay more than the total.
    await dialog.getByRole("textbox", { name: "Amount (৳)" }).fill("60");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(dialog.locator("#pos-payment-error")).toHaveText(
      "The payments are more than the total. Only cash gives change.",
    );
    await dialog.getByRole("textbox", { name: "Amount (৳)" }).fill("57.50");
    await dialog.getByRole("button", { name: "Finalize payment" }).click();
    await expect(done(page, "total")).toHaveText("৳57.50");
    await expect(done(page, "change")).toHaveText("৳0.00");
    // A card payment does not touch the drawer; 23 pieces left the shelf.
    expect((await current(page))!.expectedCash).toBe(50_000);
    await page.getByRole("button", { name: "New sale" }).click();
    await search(page).fill(name);
    await expect(
      page.getByRole("listbox", { name: "Matching products" }).getByRole("option", {
        name: new RegExp(`^${name}`),
      }),
    ).toContainText("77 in stock");
    await search(page).fill("");

    // The header's working branch can differ from the register's location: the screen says so.
    const branches = (
      (await (await page.request.get("/api/v1/me")).json()) as {
        branches: { id: string; name: string }[];
      }
    ).branches;
    const other = branches.find((b) => b.id !== main.id);
    if (other) {
      await search(page).focus();
      await scan(page, `POSCARD-${n}-BC`);
      await page.getByRole("combobox", { name: "Branch" }).selectOption(other.id);
      await expect(
        page.getByText(/Your working branch is .+, but your open register is at Main Branch/),
      ).toBeVisible();
      // The cart is still there and still sells from the register's location.
      await expect(page.locator("#pos-cart tbody tr")).toHaveCount(1);
      await expect(page.getByText("Selling at Main Branch")).toBeVisible();
      await noPageOverflow(page);
      await page.screenshot({ path: shot("08-other-branch", project), fullPage: true });
      await page.getByRole("combobox", { name: "Branch" }).selectOption(main.id);
      await page.locator("#pos-bar").getByRole("button", { name: "Cancel sale" }).click();
      await page
        .getByRole("dialog", { name: "Cancel this sale?" })
        .getByRole("button", { name: "Empty the cart" })
        .click();
    }
    await closeRegister(page, origin);

    // Someone who may not sell has no POS: no menu entry, no page, no lookups.
    await page.context().clearCookies();
    await signIn(page, "noaccess");
    await page.goto("/pos");
    await expect(search(page)).toHaveCount(0);
    await expect(page.getByRole("link", { name: "POS", exact: true })).toHaveCount(0);
    expect((await page.request.get("/api/v1/pos/products")).status()).toBe(403);
    expect((await page.request.get("/api/v1/pos/customers")).status()).toBe(403);
  });
});
