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

const NO: Record<string, string> = {
  "desktop-1366": "1",
  "desktop-1920": "2",
  "tablet-768": "3",
  "phone-360": "4",
};
/** Asia/Dhaka date `offset` days from today (UTC+6, no DST), computed apart from the app code. */
function dhaka(offset: number) {
  const d = new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000);
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return { iso: `${d.getUTCFullYear()}-${mm}-${dd}`, shown: `${dd}-${mm}-${d.getUTCFullYear()}` };
}
const shot = (name: string, project: string) => `qa-artifacts/M04.05/${name}-${project}.png`;

/** One product with two lots at Main Branch (one expired), and one that was never stocked. */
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
  // No project tag in the unit name: other specs count rows that carry their tag.
  const unit = await post("/api/v1/units", {
    name: `Capsule V${n}`,
    shortName: "Cap",
    allowDecimal: false,
  });
  const product = (name: string, alertQuantity: string) =>
    post("/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "2.50",
      sellingPrice: "4",
      alertQuantity,
      packs: [],
      barcodes: [],
    });
  const held = `Stokvex ${tag}`;
  const never = `Stokzero ${tag}`;
  const heldId = (await product(held, "10")).id;
  await product(never, "5");
  const me = (await (await page.request.get("/api/v1/me")).json()) as {
    branches: { id: string; name: string }[];
  };
  const main = me.branches.find((b) => b.name === "Main Branch")!;
  await post(
    `/api/v1/products/${heldId}/opening-stock`,
    {
      branchId: main.id,
      lines: [
        { quantity: "4", unitCost: "2.50", lotNumber: `SV-${n}A`, expiryDate: dhaka(20).iso },
        { quantity: "3", unitCost: "2.50", lotNumber: `SV-${n}B`, expiryDate: dhaka(-2).iso },
      ],
    },
    `e2e-stock-view-${n}-${Date.now()}`,
  );
  return { tag, n, held, never, main };
}

test.describe("stock report, stock expiry and dashboard alerts (M04.05)", () => {
  test("owner reads stock by product and by batch, and follows the dashboard alerts", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    await signIn(page, "owner");
    const s = await seed(page, baseURL!, project);

    // Stock Report: one row per location.
    await openNav(page, "Inventory & Expiry", "Stock Report", isDesktop);
    await expect(page).toHaveURL(/\/stock$/);
    await expect(page.getByRole("heading", { name: "Stock Report", level: 1 })).toBeVisible();
    const search = page.getByRole("searchbox", { name: "Search" });
    await search.fill(`stokvex ${s.tag}`);
    await page.getByRole("button", { name: "Search" }).click();
    const rows = page.locator("#stock-table tbody tr");
    await expect(rows).toHaveCount(2);
    const filters = page.getByRole("region", { name: "Filters" });
    await filters.getByLabel("Business Location").selectOption({ label: "Main Branch" });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/branch=/);
    await expect(rows).toHaveCount(1);
    const cell = (col: string) => rows.first().locator(`[data-col="${col}"]`);
    await expect(cell("product")).toHaveText(s.held);
    await expect(cell("location")).toHaveText("Main Branch");
    await expect(cell("quantity")).toHaveText("7 Cap");
    await expect(cell("alert")).toHaveText("10");
    await expect(cell("status")).toHaveText("Low");
    await expect(cell("expiry")).toContainText(dhaka(-2).shown);
    await expect(cell("expiry")).toContainText("Expired");
    await expect(cell("value")).toHaveText("৳17.50");
    await expect(page.locator('#stock-value-total [data-sum="value"]')).toHaveText("৳17.50");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("report", project), fullPage: true });
    // The same product at the other location, and the one never stocked, are out of stock.
    await filters.getByLabel("View Stocks").selectOption("out");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No matching records")).toBeVisible();
    await page.goto(`/stock?view=out&q=${encodeURIComponent(`stokzero ${s.tag}`)}`);
    await expect(rows).toHaveCount(2);
    await expect(rows.first().locator('[data-col="status"]')).toHaveText("Out of stock");
    await expect(rows.first().locator('[data-col="quantity"]')).toHaveText("0 Cap");
    await page.goto(`/stock?view=out&q=${encodeURIComponent(`stokvex ${s.tag}`)}`);
    await expect(rows).toHaveCount(1);
    await expect(cell("location")).toHaveText("Second Branch");
    await page.goto(`/stock?view=alert&q=${encodeURIComponent(`stokvex ${s.tag}`)}`);
    await expect(rows).toHaveCount(2);
    const csv = await page.request.get(
      `/api/v1/stock/report/export?view=in&q=${encodeURIComponent(`stokvex ${s.tag}`)}`,
    );
    expect(await csv.text()).toMatch(
      new RegExp(`${s.held},[^,]+,Main Branch,,,,7,Cap,10,Low,${dhaka(-2).shown},17\\.50`),
    );

    // Stock Expiry: one row per batch, the expired one first.
    await page
      .getByRole("navigation", { name: "Stock views" })
      .getByRole("link", { name: "Stock Expiry" })
      .click();
    await expect(page).toHaveURL(/\/stock\/expiry$/);
    await search.fill(`stokvex ${s.tag}`);
    await page.getByRole("button", { name: "Search" }).click();
    const batches = page.locator("#expiry-table tbody tr");
    await expect(batches).toHaveCount(2);
    const bcell = (i: number, col: string) => batches.nth(i).locator(`[data-col="${col}"]`);
    await expect(bcell(0, "lot")).toHaveText(`SV-${s.n}B`);
    await expect(bcell(0, "quantity")).toHaveText("3 Cap");
    await expect(bcell(0, "expiry")).toContainText(dhaka(-2).shown);
    await expect(bcell(0, "expiry")).toContainText("Expired");
    await expect(bcell(0, "days")).toHaveText("2 ago");
    await expect(bcell(1, "lot")).toHaveText(`SV-${s.n}A`);
    await expect(bcell(1, "expiry")).toContainText("Expires soon");
    await expect(bcell(1, "days")).toHaveText("20");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("expiry", project), fullPage: true });
    await filters.getByLabel("View Stocks").selectOption("expired");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/view=expired/);
    await expect(batches).toHaveCount(1);
    await expect(bcell(0, "lot")).toHaveText(`SV-${s.n}B`);
    await filters.getByLabel("View Stocks").selectOption("d30");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(batches).toHaveCount(1);
    await expect(bcell(0, "lot")).toHaveText(`SV-${s.n}A`);
    await filters.getByLabel("View Stocks").selectOption("none");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No matching records")).toBeVisible();
    const expCsv = await page.request.get(
      `/api/v1/stock/expiry/export?view=expired&q=${encodeURIComponent(`stokvex ${s.tag}`)}`,
    );
    expect(await expCsv.text()).toContain(
      `,Main Branch,3,Cap,SV-${s.n}B,${dhaka(-2).shown},-2,Expired`,
    );

    // Dashboard: the two alerts for the selected location open exactly what they count.
    await page.goto("/dashboard");
    const low = page.getByRole("region", { name: "Product Stock Alert" });
    const lowCount = Number(await low.locator('[data-count="low"]').innerText());
    expect(lowCount).toBeGreaterThanOrEqual(1);
    const exp = page.getByRole("region", { name: "Product Expiry Alert" });
    const expCount = Number(await exp.locator('[data-count="expiry"]').innerText());
    expect(expCount).toBeGreaterThanOrEqual(2);
    await expect(exp).toContainText("Expired");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("dashboard", project), fullPage: true });
    await low.getByRole("link", { name: `View all ${lowCount}` }).click();
    await expect(page).toHaveURL(/\/stock\?view=alert&branch=/);
    await expect(page.getByText(new RegExp(`of ${lowCount} entries$`))).toBeVisible();
    await page.goto("/dashboard");
    await exp.getByRole("link", { name: `View all ${expCount}` }).click();
    await expect(page).toHaveURL(/\/stock\/expiry\?view=attention&branch=/);
    await expect(page.getByText(new RegExp(`of ${expCount} entries$`))).toBeVisible();

    // The product list links to the report, as the reference's tab does.
    await page.goto("/products");
    await page.locator("main").getByRole("link", { name: "Stock Report" }).click();
    await expect(page).toHaveURL(/\/stock$/);
  });

  test("cashier sees neither the stock views nor the alerts", async ({ page }) => {
    await signIn(page, "cashier");
    await expect(page.getByRole("region", { name: "Product Stock Alert" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Product Expiry Alert" })).toHaveCount(0);
    for (const path of ["/stock", "/stock/expiry"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    for (const path of ["report", "report/export", "expiry", "expiry/export"]) {
      expect((await page.request.get(`/api/v1/stock/${path}`)).status(), path).toBe(403);
    }
  });
});
