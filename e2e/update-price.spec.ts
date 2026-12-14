import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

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

test.describe("product filters and Update Price (M03.04)", () => {
  test("owner filters the list and updates two prices in one save", async ({
    page,
    baseURL,
  }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const headers = { origin: baseURL! };
    await signIn(page, "owner");
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(path, { data, headers });
      expect(res.status(), `${path} ${await res.text()}`).toBe(201);
      return (await res.json()) as { id: string; updatedAt: string };
    };
    const unit = await post("/api/v1/units", {
      name: `Vial ${tag}`,
      shortName: "Vial",
      allowDecimal: false,
    });
    const category = await post("/api/v1/categories", { name: `Injection ${tag}` });
    const product = (name: string, over: Record<string, unknown> = {}) =>
      post("/api/v1/products", {
        name,
        barcodeType: "c128",
        unitId: unit.id,
        purchasePrice: "10",
        sellingPrice: "12",
        packs: [],
        barcodes: [],
        ...over,
      });
    const one = await product(`Alpha ${tag}`, { categoryId: category.id });
    const two = await product(`Beta ${tag}`, { categoryId: category.id });
    const three = await product(`Gamma ${tag}`);

    // List filters.
    await openNav(page, "Products", "List Products", isDesktop(info.project.name));
    await page
      .getByRole("region", { name: "Filters" })
      .getByLabel("Category")
      .selectOption({ label: `Injection ${tag}` });
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/category=/);
    const names = page.locator('#products-table tbody td[data-col="name"]');
    await expect(names).toHaveText([new RegExp(`Alpha ${tag}`), new RegExp(`Beta ${tag}`)]);
    // The search keeps the filter.
    await page.getByRole("searchbox", { name: "Search" }).fill("Beta");
    await page.getByRole("search").getByRole("button", { name: "Search" }).click();
    await expect(names).toHaveText([new RegExp(`Beta ${tag}`)]);
    await expect(page).toHaveURL(/category=/);
    await page.goto(`/products?unit=${unit.id}&category=none`);
    await expect(names).toHaveText([new RegExp(`Gamma ${tag}`)]);
    await noSeriousA11y(page);

    // Update Price: only its own sidebar entry is highlighted.
    await openNav(page, "Products", "Update Price", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/products\/update-price$/);
    await expect(page.getByRole("heading", { name: "Update Price", level: 1 })).toBeVisible();
    if (isDesktop(info.project.name)) {
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await expect(nav.locator('[aria-current="page"]')).toHaveText("Update Price");
    }
    await page.goto(`/products/update-price?unit=${unit.id}`);
    const save = page.getByRole("button", { name: "Save changes" });
    await expect(save).toBeDisabled();
    await expect(page.getByText("No changes yet")).toBeVisible();

    const selling = (name: string) => page.getByLabel(`Selling price of ${name}`);
    const purchase = (name: string) => page.getByLabel(`Purchase price of ${name}`);
    // Retyping the same amount is not a change.
    await selling(`Alpha ${tag}`).fill("12");
    await expect(save).toBeDisabled();
    await selling(`Alpha ${tag}`).fill("15");
    await purchase(`Beta ${tag}`).fill("11.5");
    await selling(`Gamma ${tag}`).fill("0");
    await expect(page.getByText("3 changed")).toBeVisible();
    await page.screenshot({
      path: `qa-artifacts/M03.04/editing-${info.project.name}.png`,
      fullPage: true,
    });

    // One invalid row: nothing is saved and the row is marked.
    await save.click();
    await expect(page.locator("form").getByRole("alert").first()).toHaveText(
      "Please fix the highlighted fields.",
    );
    await expect(page.getByText("Enter an amount above 0, at most 2 decimals")).toBeVisible();
    await expect(selling(`Gamma ${tag}`)).toBeFocused();
    const fresh = async (id: string) =>
      (await (await page.request.get(`/api/v1/products/${id}`)).json()) as {
        sellingPrice: number;
        purchasePrice: number;
      };
    expect((await fresh(one.id)).sellingPrice).toBe(1200);
    await noSeriousA11y(page);

    await selling(`Gamma ${tag}`).fill("12.00");
    await expect(page.getByText("2 changed")).toBeVisible();
    await save.click();
    await expect(page.getByRole("status")).toHaveText("2 products updated.");
    await expect(selling(`Alpha ${tag}`)).toHaveValue("15.00");
    await expect(purchase(`Beta ${tag}`)).toHaveValue("11.50");
    await expect(save).toBeDisabled();
    expect(await fresh(one.id)).toMatchObject({ sellingPrice: 1500, purchasePrice: 1000 });
    expect(await fresh(two.id)).toMatchObject({ sellingPrice: 1200, purchasePrice: 1150 });
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.04/saved-${info.project.name}.png`,
      fullPage: true,
    });

    // Someone else changes a product after this page loaded: the save is refused as a whole.
    const current = (await (await page.request.get(`/api/v1/products/${three.id}`)).json()) as {
      updatedAt: string;
    };
    const other = await page.request.put("/api/v1/products/prices", {
      headers,
      data: {
        items: [
          {
            id: three.id,
            expectedUpdatedAt: current.updatedAt,
            purchasePrice: "10",
            sellingPrice: "13",
          },
        ],
      },
    });
    expect(other.status()).toBe(200);
    await selling(`Gamma ${tag}`).fill("20");
    await selling(`Alpha ${tag}`).fill("16");
    await save.click();
    await expect(page.locator("form").getByRole("alert").first()).toContainText(
      "Nothing was saved",
    );
    await expect(page.getByText("Someone else changed this product")).toBeVisible();
    expect((await fresh(one.id)).sellingPrice).toBe(1500);
    expect((await fresh(three.id)).sellingPrice).toBe(1300);

    for (const id of [one.id, two.id, three.id]) {
      expect((await page.request.delete(`/api/v1/products/${id}`, { headers })).status()).toBe(204);
    }
    expect((await page.request.delete(`/api/v1/units/${unit.id}`, { headers })).status()).toBe(204);
    expect(
      (await page.request.delete(`/api/v1/categories/${category.id}`, { headers })).status(),
    ).toBe(204);
  });

  test("cashier has no access to Update Price", async ({ page, baseURL }) => {
    await signIn(page, "cashier");
    await page.goto("/products/update-price");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    const res = await page.request.put("/api/v1/products/prices", {
      headers: { origin: baseURL! },
      data: { items: [] },
    });
    expect(res.status()).toBe(403);
  });
});
