import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

// Phase 1 of the module plan: settings, and tax, shipping and rounding at the counter.
// A step that cannot be done fails soon, and leaves time to put the settings back.
test.use({ actionTimeout: 10_000 });

const isDesktop = (project: string) => project.startsWith("desktop");
const shot = (name: string, project: string) => `qa-artifacts/P1/${name}-${project}.png`;

async function clean(page: Page) {
  expect(
    await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    ),
  ).toBeLessThanOrEqual(0);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}
/** The row of a settings list that starts with this name. */
const row = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("button", { name: `Edit ${name}` }) });

/** Sets the default tax and the rounding through the form, as the owner would. */
async function selling(page: Page, tax: string, round: string) {
  await page.goto("/settings/business");
  await page.getByLabel("Order tax of a new sale").selectOption({ label: tax });
  await page.getByLabel("Round off sale totals").selectOption({ label: round });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
}

test.describe("settings", () => {
  test("every card of the hub opens its screen; no overflow, accessible", async ({
    page,
  }, info) => {
    test.slow();
    await signIn(page, "owner");
    if (!isDesktop(info.project.name))
      await page.getByRole("button", { name: "Open menu" }).click();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Settings" })
      .click();
    await expect(page).toHaveURL(/\/settings$/);
    await clean(page);
    await page.screenshot({ path: shot("hub", info.project.name) });
    for (const name of [
      "Business settings",
      "Business locations",
      "Invoice settings",
      "Barcode settings",
      "Receipt printers",
      "Tax rates",
      "Extra fields",
    ]) {
      await page.locator("#main").getByRole("link", { name }).click();
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
      await clean(page);
      await page.locator("#main").getByRole("link", { name: "Settings", exact: true }).click();
      await expect(page).toHaveURL(/\/settings$/);
    }
  });

  test("a cashier has no settings", async ({ page }, info) => {
    await signIn(page, "cashier");
    if (!isDesktop(info.project.name))
      await page.getByRole("button", { name: "Open menu" }).click();
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "Home" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveCount(0);
    for (const path of ["/settings", "/settings/business", "/settings/tax-rates"]) {
      await page.goto(path);
      await expect(page.getByText("You don't have access to this page")).toBeVisible();
    }
  });

  test("tax and rounding from Settings, shipping at the POS, all on the receipt", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const tag = project.replace(/-/g, "_");
    const origin = baseURL!;
    page.on("dialog", (d) => void d.accept());
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(path, {
        data,
        headers: { origin, "idempotency-key": `e2e-set-${tag}-${path.length}-${Date.now()}` },
      });
      expect(res.status(), `${path} ${await res.text()}`).toBe(201);
      return (await res.json()) as { id: string };
    };
    await signIn(page, "owner");

    // A tax: refused without a rate, then added, found and changed.
    await page.goto("/settings/tax-rates");
    await page.getByRole("button", { name: "Add tax rate" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(`Vat ${tag}`);
    await dialog.getByLabel("Rate %").fill("abc");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Please fix the highlighted fields.");
    await expect(dialog.getByLabel("Rate %")).toBeFocused();
    await dialog.getByLabel("Rate %").fill("5");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(row(page, `Vat ${tag}`)).toContainText("5%");
    await row(page, `Vat ${tag}`).getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("dialog");
    await edit.getByLabel("Rate %").fill("7.5");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(row(page, `Vat ${tag}`)).toContainText("7.5%");

    await selling(page, `Vat ${tag} (7.5%)`, "To the nearest ৳1");
    await page.goto("/settings/tax-rates");
    await expect(row(page, `Vat ${tag}`)).toContainText("Default");

    try {
      const unit = await post("/api/v1/units", {
        // Without the tag: units.spec.ts searches for it.
        name: `Setunit ${"abcd"[["desktop-1366", "desktop-1920", "tablet-768", "phone-360"].indexOf(project)]}`,
        shortName: "Su",
        allowDecimal: false,
      });
      const name = `Setmed ${tag}`;
      const product = await post("/api/v1/products", {
        name,
        barcodeType: "c128",
        unitId: unit.id,
        purchasePrice: "6",
        sellingPrice: "10.50",
        packs: [],
        barcodes: [],
      });
      const me = (await (await page.request.get("/api/v1/me")).json()) as {
        branches: { id: string; name: string }[];
      };
      const branchId = me.branches.find((b) => b.name === "Main Branch")!.id;
      await post(`/api/v1/products/${product.id}/opening-stock`, {
        branchId,
        lines: [{ quantity: "50", unitCost: "6", lotNumber: "SET1", expiryDate: "2030-01-31" }],
      });
      const { register } = (await (await page.request.get("/api/v1/registers/current")).json()) as {
        register: { id: string } | null;
      };
      if (!register) await post("/api/v1/registers", { branchId, openingCash: "0" });

      await page.goto("/pos");
      const search = page.getByRole("combobox", { name: "Product search" });
      await search.fill(name);
      await search.press("Enter");
      const figure = (f: string) => page.locator(`#pos-totals [data-figure="${f}"]`);
      // 10.50 + 0.79 = 11.29 → 11.00.
      await expect(figure("subtotal")).toHaveText("৳10.50");
      await expect(page.locator("#pos-totals")).toContainText("৳0.79");
      await expect(page.getByText("Total payable").locator("..")).toContainText("৳11.00");
      await page.getByLabel("Shipping", { exact: true }).fill("40");
      await expect(page.getByText("Total payable").locator("..")).toContainText("৳51.00");
      await clean(page);
      await page.screenshot({ path: shot("pos-charges", project) });

      await page.getByRole("button", { name: "Cash", exact: true }).click();
      await page.getByRole("button", { name: "Finalize payment" }).click();
      await expect(page.locator("#pos-done")).toContainText("৳51.00");
      const href = await page.getByRole("link", { name: "View the sale" }).getAttribute("href");
      await page.goto(`${href}/receipt?paper=80mm`);
      const receipt = page.locator("#main");
      for (const text of [
        `Vat ${tag} (7.5%)`,
        "৳0.79",
        "Shipping",
        "৳40.00",
        "Round off",
        "৳51.00",
      ])
        await expect(receipt).toContainText(text);
      await expect(receipt).toContainText("Fifty-One Taka Only");
      await page.screenshot({ path: shot("receipt", project), fullPage: true });
    } finally {
      // The other specs count without tax.
      await selling(page, "No tax", "Do not round");
      const now = (await (await page.request.get("/api/v1/registers/current")).json()) as {
        register: { id: string; expectedCash: number } | null;
      };
      if (now.register) {
        await page.request.post(`/api/v1/registers/${now.register.id}/close`, {
          data: {
            countedCash: (now.register.expectedCash / 100).toFixed(2),
            cardSlips: "0",
            cheques: "0",
            note: "",
          },
          headers: { origin },
        });
      }
    }
  });
});
