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
const shot = (name: string, project: string) => `qa-artifacts/M05.08/${name}-${project}.png`;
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
const search = (page: Page) => page.getByRole("combobox", { name: "Product search" });
const dhakaDay = (offset: number) =>
  new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe("choosing the lot at the counter (M05.08)", () => {
  test("owner: chooses a later lot with a reason, the sale takes it and shows why; a saved cart drops it", async ({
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
      name: `Lotpack K${n}`,
      shortName: "Lk",
      allowDecimal: false,
    });
    const product = `Lotpicker ${tag}`;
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
    const early = `EARLY-${n}`;
    const late = `LATE-${n}`;
    const gone = `GONE-${n}`;
    await post(
      `/api/v1/products/${p.id}/opening-stock`,
      {
        branchId: main.id,
        lines: [
          { quantity: "10", unitCost: "5", lotNumber: early, expiryDate: dhakaDay(40) },
          { quantity: "6", unitCost: "5", lotNumber: late, expiryDate: dhakaDay(200) },
          { quantity: "4", unitCost: "5", lotNumber: gone, expiryDate: dhakaDay(0) },
        ],
      },
      `e2e-lots-stock-${n}-${Date.now()}`,
    );
    await post("/api/v1/registers", { branchId: main.id, openingCash: "100" });

    await page.goto("/pos");
    await search(page).fill(product);
    await search(page).press("Enter");
    const cartLine = page.locator(`#pos-cart tr[data-line="${product}"]`);
    await expect(cartLine).toBeVisible();
    await page.getByRole("textbox", { name: `Quantity of ${product}` }).fill("3");
    await page.getByRole("button", { name: `Choose the lot of ${product}` }).click();
    const dialog = page.getByRole("dialog", { name: `Choose the lot of ${product}` });
    await expect(dialog).toBeVisible();
    const offered = dialog.locator("[data-lots] li");
    await expect(offered).toHaveCount(2);
    await expect(offered.nth(0)).toContainText(early);
    await expect(offered.nth(1)).toContainText(late);
    await expect(dialog).not.toContainText(gone);
    // A reason is required.
    await dialog.getByRole("radio", { name: new RegExp(late) }).check();
    await dialog.getByRole("button", { name: "Use this lot" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Give the reason (at least 3 characters)");
    await dialog
      .getByRole("textbox", { name: "Reason for choosing this lot" })
      .fill("Customer travels for six months");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await noSeriousA11y(page);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("01-choose-lot", project) });
    await dialog.getByRole("button", { name: "Use this lot" }).click();
    await expect(dialog).toBeHidden();
    await expect(cartLine.locator("[data-line-lot]")).toContainText(`Lot ${late}`);
    await expect(cartLine.locator("[data-line-lot]")).toContainText("(chosen)");
    await expect(cartLine).not.toContainText("Next expiry");
    await noPageOverflow(page);

    // Clearing the choice and choosing again.
    await page.getByRole("button", { name: `Sell ${product} first expiry first again` }).click();
    await expect(cartLine.locator("[data-line-lot]")).toHaveCount(0);
    await page.getByRole("button", { name: `Choose the lot of ${product}` }).click();
    await dialog.getByRole("radio", { name: new RegExp(late) }).check();
    await dialog
      .getByRole("textbox", { name: "Reason for choosing this lot" })
      .fill("Customer travels for six months");
    await dialog.getByRole("button", { name: "Use this lot" }).click();
    await expect(cartLine.locator("[data-line-lot]")).toContainText(`Lot ${late}`);
    if (n === 1 || n === 4) await page.screenshot({ path: shot("02-cart-lot", project) });

    await page.locator("#pos-bar").getByRole("button", { name: "Multiple Pay" }).click();
    const pay = page.locator("#pos-payment");
    await pay.getByRole("button", { name: "Finalize payment" }).click();
    const saved = page.getByRole("status").filter({ hasText: /Sale INV\d{4}\/\d{4} saved/ });
    await expect(saved).toBeVisible();
    const invoice = /INV\d{4}\/\d{4}/.exec((await saved.textContent()) ?? "")![0];

    // The sale view: 3 from the late lot, and why.
    await page.goto(`/sales?q=${encodeURIComponent(invoice)}`);
    await page.getByRole("link", { name: invoice }).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(invoice);
    const lots = page.locator("main").getByText(`3 from ${late}`);
    await expect(lots).toBeVisible();
    await expect(page.locator('[data-sale-line="lot-reason"]')).toHaveText(
      "Lot chosen by the seller: Customer travels for six months",
    );
    await expect(page.locator("main")).not.toContainText(`from ${early}`);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    if (n === 1 || n === 4)
      await page.screenshot({ path: shot("03-sale-view", project), fullPage: true });

    // A draft saved from a cart with a lot does not keep it.
    const draft = await post<{ id: string }>(
      "/api/v1/sale-drafts",
      {
        kind: "draft",
        lines: [{ productId: p.id, quantity: "1", batchId: p.id, lotReason: "kept?" }],
        discount: { type: "none", value: "" },
      },
      `e2e-lots-draft-${n}-${Date.now()}`,
    );
    const got = await page.request.get(`/api/v1/sale-drafts/${draft.id}`);
    expect(JSON.stringify(await got.json())).not.toContain("kept?");
    await closeRegister(page, origin);
  });

  test("a cashier sees no lot choice at the counter and the lots API refuses", async ({
    page,
    baseURL,
  }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const origin = baseURL!;
    await signIn(page, "cashier");
    await closeRegister(page, origin);
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    const main = me.branches.find((b) => b.name === "Main Branch")!;
    await api(page, origin)("/api/v1/registers", { branchId: main.id, openingCash: "0" });
    const product = `Lotpicker ${tag}`;
    await page.goto("/pos");
    await search(page).fill(product);
    await search(page).press("Enter");
    await expect(page.locator(`#pos-cart tr[data-line="${product}"]`)).toBeVisible();
    await expect(page.getByRole("button", { name: `Choose the lot of ${product}` })).toHaveCount(0);
    const found = (await (
      await page.request.get(`/api/v1/pos/products?q=${encodeURIComponent(product)}`)
    ).json()) as { items: { id: string }[] };
    const lots = await page.request.get(`/api/v1/pos/products/${found.items[0]!.id}/lots`);
    expect(lots.status()).toBe(403);
    // Leave the counter empty for the next run.
    await page.getByRole("button", { name: `Remove ${product}` }).click();
    await closeRegister(page, origin);
  });
});
