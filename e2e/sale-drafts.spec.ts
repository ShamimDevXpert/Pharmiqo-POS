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
const shot = (name: string, project: string) => `qa-artifacts/M05.06/${name}-${project}.png`;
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
    return (await res.json()) as { id: string };
  };
}
const mainBranch = async (page: Page) =>
  (
    (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    }
  ).branches.find((b) => b.name === "Main Branch")!;
/** window.print() in the page or in the hidden print frame is counted in the top page. */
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

const search = (page: Page) => page.getByRole("combobox", { name: "Product search" });
const message = (page: Page) => page.locator("#pos-message");
async function addToCart(page: Page, name: string, quantity: string) {
  await search(page).fill(name);
  await search(page).press("Enter");
  const line = page.locator(`#pos-cart tr[data-line="${name}"]`);
  await expect(line).toBeVisible();
  await page.getByRole("textbox", { name: `Quantity of ${name}` }).fill(quantity);
  await expect(page.locator("#pos-payable")).not.toHaveText("—");
}
const refIn = async (page: Page, prefix: string) => {
  const text = (await message(page).textContent()) ?? "";
  const ref = new RegExp(`${prefix}\\d{4}/\\d{4}`).exec(text)?.[0];
  expect(ref, text).toBeTruthy();
  return ref!;
};

test.describe("drafts, quotations and suspended sales (M05.06)", () => {
  test("owner: quotation, suspend, draft, recent transactions, notes, lists and printouts", async ({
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
    page.on("dialog", (d) => void d.accept());
    await countPrints(page);
    await signIn(page, "owner");
    await closeRegister(page, origin);

    const unit = await post("/api/v1/units", {
      name: `Quire Q${n}`,
      shortName: "Sc",
      allowDecimal: false,
    });
    const name = `Draftovex ${tag}`;
    const product = await post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "5",
      sellingPrice: "12.50",
      alertQuantity: "0",
      packs: [],
      barcodes: [],
    });
    const main = await mainBranch(page);
    await post(
      `/api/v1/products/${product.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [{ quantity: "100", unitCost: "5", lotNumber: `DQ-${n}`, expiryDate: null }],
      },
      `e2e-draft-stock-${n}-${Date.now()}`,
    );
    await post("/api/v1/registers", { branchId: main.id, openingCash: "500" });

    await page.goto("/pos");
    const suspendedButton = page.locator("#pos-suspended-open");
    await expect(suspendedButton).toHaveText("Suspended sales (0)");

    // A quotation: saved, the cart is free again, and it prints from the counter.
    await addToCart(page, name, "3");
    await expect(page.locator("#pos-payable")).toHaveText("৳37.50");
    // The pay bar, now with eight buttons, never covers the end of the page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const covered = await page.evaluate(() => {
      const bar = document.getElementById("pos-bar")!.getBoundingClientRect().top;
      const sections = [...document.querySelectorAll("main section")];
      return Math.max(...sections.map((s) => s.getBoundingClientRect().bottom)) - bar;
    });
    expect(covered).toBeLessThanOrEqual(0);
    if (n >= 3) await page.screenshot({ path: shot("00-pos-cart", project) });
    await page.getByRole("button", { name: "Quotation" }).click();
    await expect(message(page)).toContainText("saved. The cart is empty for the next sale.");
    const quote = await refIn(page, "QT");
    await expect(page.locator("#pos-cart")).toHaveCount(0);
    await expect(page.locator("#pos-payable")).toHaveText("৳0.00");
    await page.locator("#pos-saved-quote").getByRole("button", { name: "Print receipt" }).click();
    await expect
      .poll(() => prints(page))
      .toContainEqual(
        expect.stringMatching(/^\/sales\/drafts\/[0-9a-f-]+\/print\?paper=80mm&autoprint=1$/),
      );

    // Suspend with a note; the count follows.
    await addToCart(page, name, "2");
    await page.getByRole("button", { name: "Suspend", exact: true }).click();
    const suspend = page.locator("#pos-suspend");
    await expect(suspend).toBeVisible();
    await noSeriousA11y(page);
    await suspend.getByLabel("Suspend note").fill("Back at 5 pm");
    await suspend.getByRole("button", { name: "Suspend sale" }).click();
    await expect(message(page)).toContainText("Sale suspended as SP");
    const suspended = await refIn(page, "SP");
    await expect(suspendedButton).toHaveText("Suspended sales (1)");

    // A draft.
    await addToCart(page, name, "1");
    await page.getByRole("button", { name: "Draft", exact: true }).click();
    await expect(message(page)).toContainText("Draft DR");
    const draft = await refIn(page, "DR");

    // Recent Transactions: open the quotation into the counter.
    await page.locator("#pos-recent-open").click();
    const recent = page.locator("#pos-recent");
    await expect(recent).toBeVisible();
    await recent.getByRole("tab", { name: /Quotation/ }).click();
    await expect(recent.locator(`li[data-ref="${quote}"]`)).toBeVisible();
    await noSeriousA11y(page);
    if (n === 1) await page.screenshot({ path: shot("01-recent", project) });
    await recent.getByRole("button", { name: `Open ${quote}` }).click();
    await expect(recent).toBeHidden();
    await expect(page.locator("#pos-opened")).toContainText(`Quotation ${quote}`);
    await expect(page.getByRole("textbox", { name: `Quantity of ${name}` })).toHaveValue("3");
    await expect(page.locator("#pos-payable")).toHaveText("৳37.50");

    // Sold with a payment note, a sell note and a staff note.
    await page.getByRole("button", { name: "Cash", exact: true }).click();
    const pay = page.locator("#pos-payment");
    await expect(pay).toBeVisible();
    await pay.getByLabel("Payment note").fill("Paid in small notes");
    await pay.getByLabel("Sell note").fill("Thank you, come again");
    await pay.getByLabel("Staff note").fill("Checked the prescription");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("02-payment-notes", project) });
    await pay.getByRole("button", { name: "Finalize payment" }).click();
    const doneTitle = page.getByRole("status").filter({ hasText: /Sale INV\d{4}\/\d{4} saved/ });
    await expect(doneTitle).toBeVisible();
    const invoice = /INV\d{4}\/\d{4}/.exec((await doneTitle.textContent()) ?? "")![0];

    await page.getByRole("link", { name: "View the sale" }).click();
    await expect(page.getByText("Checked the prescription")).toBeVisible();
    await expect(page.getByText(quote)).toBeVisible();
    await expect(page.locator("#sale-payments")).toContainText("Paid in small notes");
    await page.getByRole("link", { name: "Print receipt" }).click();
    await expect(page.locator('#receipt [data-receipt="note"]')).toHaveText(
      "Note: Thank you, come again",
    );
    await expect(page.locator("#receipt")).not.toContainText("Checked the prescription");

    // Suspended sales: resume, then put it back and delete it.
    await page.goto("/pos");
    await expect(suspendedButton).toHaveText("Suspended sales (1)");
    await suspendedButton.click();
    const list = page.locator("#pos-suspended");
    await expect(list.locator(`li[data-ref="${suspended}"]`)).toContainText("Back at 5 pm");
    await noSeriousA11y(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("03-suspended", project) });
    await list.getByRole("button", { name: `Resume ${suspended}` }).click();
    await expect(page.locator("#pos-opened")).toContainText(`Suspended sale ${suspended}`);
    await expect(page.getByRole("textbox", { name: `Quantity of ${name}` })).toHaveValue("2");
    await page.getByRole("button", { name: "Cancel sale" }).click();
    await page.getByRole("button", { name: "Empty the cart" }).click();
    await suspendedButton.click();
    await list.getByRole("button", { name: `Delete ${suspended}` }).click();
    await list.getByRole("button", { name: `Delete ${suspended}` }).click();
    await expect(list.locator(`li[data-ref="${suspended}"]`)).toHaveCount(0);
    await list.getByRole("button", { name: "Close" }).click();
    await expect(suspendedButton).toHaveText("Suspended sales (0)");

    // Sell → Quotations: the quotation is sold as the invoice.
    await openNav(page, "Sell", "Quotations", isDesktop);
    await expect(page).toHaveURL(/\/sales\/quotations$/);
    await page.getByRole("combobox", { name: "Status" }).selectOption("all");
    await page.getByRole("button", { name: "Apply" }).click();
    const quoteRow = page.locator(`#quotations-table tr[data-ref="${quote}"]`);
    await expect(quoteRow.locator('[data-col="status"]')).toHaveText(`Sold as ${invoice}`);
    await expect(quoteRow.locator('[data-col="total"]')).toHaveText("৳37.50");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("04-quotations", project) });
    await quoteRow.getByRole("link", { name: `Print ${quote}` }).click();
    await expect(page.locator('#quotation [data-quote="ref"]')).toHaveText(quote);
    await expect(page.locator('#quotation [data-figure="total"]')).toHaveText("৳37.50");
    await expect(page.locator('#quotation [data-quote="validity"]')).toHaveText(
      "Prices as on the quotation date. Stock is not reserved.",
    );
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1) await page.screenshot({ path: shot("05-quotation-a4", project) });

    // Sell → Drafts: open the draft in the POS from the list, then delete it there.
    await openNav(page, "Sell", "Drafts", isDesktop);
    await expect(page).toHaveURL(/\/sales\/drafts$/);
    const draftRow = page.locator(`#drafts-table tr[data-ref="${draft}"]`);
    await expect(draftRow.locator('[data-col="status"]')).toHaveText("Open");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await draftRow.getByRole("link", { name: `Open in POS ${draft}` }).click();
    await expect(page).toHaveURL(/\/pos$/);
    await expect(page.locator("#pos-opened")).toContainText(`Draft ${draft}`);
    await expect(page.getByRole("textbox", { name: `Quantity of ${name}` })).toHaveValue("1");
    await page.getByRole("button", { name: "Cancel sale" }).click();
    await page.getByRole("button", { name: "Empty the cart" }).click();
    await page.goto("/sales/drafts");
    await draftRow.getByRole("button", { name: `Delete ${draft}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Deleted." })).toBeVisible();
    await expect(draftRow).toHaveCount(0);

    await closeRegister(page, origin);
  });

  test("a user without sales permissions sees no draft lists", async ({ page }) => {
    await signIn(page, "noaccess");
    const res = await page.goto("/sales/drafts");
    expect(res?.status()).toBeLessThan(500);
    await expect(page.getByRole("heading", { name: "Drafts" })).toHaveCount(0);
    const api = await page.request.get("/api/v1/sale-drafts?kind=draft");
    expect(api.status()).toBe(403);
  });
});
