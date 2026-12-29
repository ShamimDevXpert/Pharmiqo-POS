import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";
import { chooseLanguage, openNav, signIn } from "./helpers";

/** Reads well: no serious accessibility problem and nothing wider than the screen. */
async function pageIsSound(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
  expect(
    await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    ),
  ).toBeLessThanOrEqual(0);
}
/** The whole page, from the top: a sticky header would else be drawn in the middle. */
const shot = async (page: Page, name: string, project: string) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `qa-artifacts/P3/${name}-${project}.png`, fullPage: true });
};
const dhaka = (offset: number) =>
  new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
let calls = 0;
const poster =
  (page: Page, origin: string) =>
  async <T = { id: string }>(path: string, data: unknown) => {
    const res = await page.request.post(path, {
      data,
      headers: { origin, "idempotency-key": `e2e-stockdoc-${Date.now()}-${++calls}` },
    });
    expect([200, 201], `${path} ${await res.text()}`).toContain(res.status());
    return (await res.json()) as T;
  };

/** One product with a good and an expired lot at the main branch, named after the screen size. */
async function setup(page: Page, origin: string, project: string, what: string) {
  const post = poster(page, origin);
  const tag = `${what} ${project.replace(/-/g, "_")}`;
  const unit = await post("/api/v1/units", {
    // No screen name in it: the units spec counts the units that carry one.
    name: `Movepack ${what} ${["desktop-1366", "desktop-1920", "tablet-768", "phone-360"].indexOf(project) + 1}`,
    shortName: "Mv",
    allowDecimal: false,
  });
  const product = `Movex ${tag}`;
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
  const other = me.branches.find((b) => b.name !== "Main Branch")!;
  const good = `GOOD-${what}-${project}`;
  const old = `PAST-${what}-${project}`;
  await post(`/api/v1/products/${p.id}/opening-stock`, {
    branchId: main.id,
    lines: [
      { quantity: "50", unitCost: "5", lotNumber: good, expiryDate: dhaka(200) },
      { quantity: "8", unitCost: "5", lotNumber: old, expiryDate: dhaka(0) },
    ],
  });
  return { post, productId: p.id, product, main, other, good, old };
}
const results = (page: Page) => page.getByRole("list", { name: "Lots found" });

/** A second person, signed in on a screen of the same size. */
async function secondPerson(browser: Browser, page: Page, origin: string, username: string) {
  const context = await browser.newContext({ baseURL: origin, viewport: page.viewportSize() });
  const other = await context.newPage();
  await signIn(other, username);
  return other;
}

test.describe("stock transfers, stock adjustment and shelf positions (P3)", () => {
  test("owner: shelf position, then a transfer from pending to received", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await setup(page, baseURL!, project, "Trans");

    await page.goto(`/products/${s.productId}`);
    const place = page.locator('[data-position="Main Branch"]');
    await expect(place).toContainText("Not set");
    await place.getByRole("button", { name: "Set: Main Branch" }).click();
    const shelf = page.getByRole("dialog", { name: `${s.product}: Main Branch` });
    await shelf.getByRole("textbox", { name: "Rack" }).fill("B");
    await shelf.getByRole("textbox", { name: "Row" }).fill("3");
    await shelf.getByRole("textbox", { name: "Position" }).fill("12");
    await shelf.getByRole("button", { name: "Save" }).click();
    await expect(place).toContainText("Rack B · Row 3 · Position 12");
    await pageIsSound(page);
    await shot(page, "01-product-position", project);

    await openNav(page, "Stock Transfers", "Add Stock Transfer", isDesktop);
    await expect(page.getByRole("heading", { name: "Add stock transfer", level: 1 })).toBeVisible();
    await page.getByRole("combobox", { name: "From" }).selectOption(s.main.id);
    await page.getByRole("combobox", { name: "To", exact: true }).selectOption(s.other.id);
    // Nothing to send yet: the form says so.
    await page.getByRole("button", { name: "Save as pending" }).click();
    await expect(page.locator("main").getByRole("alert")).toBeVisible();
    await expect(page.getByText("Add at least one medicine")).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search medicines to add" });
    await search.fill(s.product);
    // Only the lot that has not expired is offered.
    await expect(results(page).getByRole("button")).toHaveCount(1);
    await expect(results(page)).toContainText(s.good);
    await expect(results(page)).toContainText("shelf B / 3 / 12");
    await results(page).getByRole("button").click();
    const quantity = page.getByRole("textbox", { name: new RegExp(`^Quantity of ${s.product}`) });
    await quantity.fill("60");
    await page.getByRole("button", { name: "Save as pending" }).click();
    await expect(page.getByText("Only 50 are in stock")).toBeVisible();
    await expect(quantity).toBeFocused();
    await quantity.fill("20");
    // Room for seven digits, however long the name of the unit is.
    expect((await quantity.boundingBox())!.width).toBeGreaterThan(80);
    await expect(page.locator('[data-sum="units"]')).toHaveText("20");
    await pageIsSound(page);
    await shot(page, "02-transfer-form", project);
    await page.getByRole("button", { name: "Save as pending" }).click();

    await expect(page).toHaveURL(/\/stock-transfers\/[0-9a-f-]{36}\?saved=pending$/);
    await expect(page.getByRole("status").first()).toContainText("No stock has moved yet");
    await page.getByRole("link", { name: "Edit" }).click();
    await quantity.fill("15");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Changes saved.")).toBeVisible();
    await expect(page.locator('[data-sum="sent"]')).toHaveText("15");

    await page.getByRole("button", { name: "Send" }).click();
    await page
      .getByRole("dialog", { name: /^Send:/ })
      .getByRole("button", { name: "Send" })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("In transit");
    await expect(page.getByText("Changes saved.")).toBeHidden();
    await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
    const refNo = (await page.getByRole("heading", { level: 1 }).innerText()).match(
      /ST\d{4}\/\d{4}/,
    )![0];

    await page.getByRole("button", { name: "Receive" }).click();
    const receive = page.getByRole("dialog", { name: /^Receive:/ });
    const got = receive.getByRole("textbox", { name: new RegExp(`^${s.product}`) });
    await expect(got).toHaveValue("15");
    await got.fill("14");
    await receive.getByRole("button", { name: "Receive" }).click();
    await expect(receive).toContainText("Say what happened to the missing units");
    await pageIsSound(page);
    await shot(page, "03-receive-dialog", project);
    await receive.getByRole("textbox", { name: "Note on receiving" }).fill("One strip broken");
    await receive.getByRole("button", { name: "Receive" }).click();
    await expect(receive).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Received");
    await expect(page.locator('[data-sum="received"]')).toHaveText("14");
    await expect(page.locator("main")).toContainText("One strip broken");
    await pageIsSound(page);
    await shot(page, "04-transfer-view", project);

    await openNav(page, "Stock Transfers", "List Stock Transfers", isDesktop);
    await page.getByRole("searchbox", { name: "Search" }).fill(refNo);
    await page.getByRole("button", { name: "Search" }).click();
    const row = page.locator("#transfers-table tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row.locator('[data-col="status"]')).toHaveText("Received");
    await expect(row.locator('[data-col="units"]')).toHaveText("15");
    await expect(row.locator('[data-col="missing"]')).toHaveText("1");
    await pageIsSound(page);
    await shot(page, "05-transfer-list", project);

    const stock = (await (
      await page.request.get(`/api/v1/products/${s.productId}/stock`)
    ).json()) as { branches: { id: string; quantity: number }[] };
    const at = (id: string) => stock.branches.find((b) => b.id === id)!.quantity;
    expect([at(s.main.id), at(s.other.id)]).toEqual([43, 14]);
  });

  test("a clerk asks, the owner approves; expired stock is written off", async ({
    page,
    browser,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await setup(page, baseURL!, project, "Adjust");
    const username = `clerk_${project.replace(/-/g, "_")}`;
    const role = await s.post("/api/v1/roles", {
      name: `Clerk ${project}`,
      permissions: ["stock.view", "adjustments.create"],
    });
    await s.post("/api/v1/users", {
      firstName: "Clerk",
      lastName: project,
      email: `${username}@demo.test`,
      isActive: true,
      loginEnabled: true,
      username,
      password: E2E_PASSWORD,
      confirmPassword: E2E_PASSWORD,
      roleId: role.id,
      allBranches: false,
      branchIds: [s.main.id],
      commissionPercent: "",
      maxDiscountPercent: "",
    });

    const clerk = await secondPerson(browser, page, baseURL!, username);
    await openNav(clerk, "Stock Adjustment", "Add Stock Adjustment", isDesktop);
    await clerk.getByRole("combobox", { name: "Reason" }).selectOption("damaged");
    await clerk.getByRole("searchbox", { name: "Search medicines to add" }).fill(s.good);
    await results(clerk).getByRole("button").click();
    await clerk.getByRole("textbox", { name: /^Quantity of/ }).fill("2");
    await pageIsSound(clerk);
    await clerk.getByRole("button", { name: "Send for approval" }).click();
    await expect(clerk.getByRole("heading", { level: 1 })).toContainText("Waiting for approval");
    await expect(clerk.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(clerk.getByRole("button", { name: "Withdraw" })).toBeVisible();
    await expect(clerk.locator("main")).not.toContainText("৳");
    const url = clerk.url().replace(/\?.*/, "");
    await clerk.context().close();

    await page.goto(url);
    await expect(page.locator("main")).toContainText("50 Movepack");
    await pageIsSound(page);
    await shot(page, "06-adjustment-waiting", project);
    await page.getByRole("button", { name: "Approve" }).click();
    await page
      .getByRole("dialog", { name: /^Approve:/ })
      .getByRole("button", { name: "Approve" })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Applied");
    await expect(page.locator('[data-sum="units"]')).toHaveText("−2");

    // The owner writes the expired lot off at once.
    await openNav(page, "Stock Adjustment", "Add Stock Adjustment", isDesktop);
    await page.getByRole("combobox", { name: "Business Location" }).selectOption(s.main.id);
    await page.getByRole("combobox", { name: "Reason" }).selectOption("expired");
    await page.getByRole("button", { name: "Add all expired lots" }).click();
    const lines = page.getByRole("list", { name: "Medicines" }).getByRole("listitem");
    await expect(lines.filter({ hasText: s.old })).toHaveCount(1);
    await expect(lines.filter({ hasText: s.old }).getByRole("textbox")).toHaveValue("8");
    // Other specs leave their own expired lots here: this one writes off only its own.
    const others = lines.filter({ hasNotText: s.old });
    while ((await others.count()) > 0) await others.first().getByRole("button").click();
    await pageIsSound(page);
    await shot(page, "07-adjustment-form", project);
    await page.getByRole("button", { name: "Save and apply" }).click();
    await expect(page.getByRole("status").first()).toContainText("The stock has changed");

    await openNav(page, "Stock Adjustment", "List Stock Adjustments", isDesktop);
    await page.getByRole("searchbox", { name: "Search" }).fill(s.product);
    await page.getByRole("button", { name: "Search" }).click();
    const rows = page.locator("#adjustments-table tbody tr");
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator('[data-col="units"]')).toHaveText("−8");
    await expect(page.locator('[data-sum="removed"]')).toHaveText("৳50.00");
    await pageIsSound(page);
    await shot(page, "08-adjustment-list", project);
  });

  test("the pages speak Bangla, and a cashier sees neither menu nor page", async ({
    page,
    browser,
    baseURL,
  }, info) => {
    const project = info.project.name;
    await signIn(page, "owner");
    await chooseLanguage(page, "বাংলা", project);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await page.goto("/stock-transfers/new");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("স্টক স্থানান্তর যোগ");
    await pageIsSound(page);
    await shot(page, "09-transfer-form-bn", project);
    await page.goto("/stock-adjustments");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("স্টক সমন্বয়");
    await pageIsSound(page);

    await page.goto("/dashboard");
    await chooseLanguage(page, "English", project);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    const cashier = await secondPerson(browser, page, baseURL!, "cashier");
    if (!project.startsWith("desktop"))
      await cashier.getByRole("button", { name: "Open menu" }).click();
    const nav = cashier.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("button", { name: "Stock Transfers" })).toHaveCount(0);
    await expect(nav.getByRole("button", { name: "Stock Adjustment" })).toHaveCount(0);
    for (const path of ["/stock-transfers", "/stock-adjustments/new"]) {
      await cashier.goto(path);
      await expect(cashier.locator("main")).toContainText("have access to this page");
    }
    await cashier.context().close();
  });
});
