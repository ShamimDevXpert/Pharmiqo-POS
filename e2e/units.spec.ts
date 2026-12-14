import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");
/** Row by its Name cell (each row's hidden edit dialog also lists other units' names). */
const rowOf = (page: Page, name: string) =>
  page.locator("#units-table tbody tr", {
    has: page.locator('td[data-col="name"]', { hasText: name }),
  });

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

test.describe("units (M03.01)", () => {
  test("owner adds a base unit and a multiple, edits and deletes", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const baseName = `Tablet ${tag}`;
    const packName = `Strip ${tag}`;
    await signIn(page, "owner");
    await openNav(page, "Products", "Units", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/units$/);
    await expect(page.getByRole("heading", { name: "Units", level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Add", exact: true }).click();
    const add = page.getByRole("dialog", { name: "Add unit" });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("Unit name is required")).toBeVisible();
    await expect(add.getByText("Short name is required")).toBeVisible();
    await noSeriousA11y(page);
    await add.getByLabel(/^Name/).fill(baseName);
    await add.getByLabel(/^Short name/).fill("Tab");
    await add.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Unit added.");

    await page.getByRole("button", { name: "Add", exact: true }).click();
    await add.getByLabel(/^Name/).fill(packName);
    await add.getByLabel(/^Short name/).fill("Strp");
    await add.getByLabel("Add as multiple of other unit").check();
    await add.getByRole("button", { name: "Save" }).click();
    await expect(add.getByText("Choose a base unit")).toBeVisible();
    await add.getByLabel(/^Times base unit/).fill("10");
    await add.getByLabel(/^Base unit/).selectOption({ label: `${baseName} (Tab)` });
    await expect(add.getByText(`1 ${packName} = 10 Tab`)).toBeVisible();
    await page.screenshot({ path: `qa-artifacts/M03.01/dialog-${info.project.name}.png` });
    await add.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Unit added.");
    // Other specs add units too: search, so both rows are on the first page.
    // The list is still refreshing after the save and can reset the box: type until it sticks.
    await expect(async () => {
      await page.getByRole("searchbox", { name: "Search" }).fill(tag);
      await page.getByRole("button", { name: "Search" }).click();
      await expect(page).toHaveURL(new RegExp(`q=${tag}`), { timeout: 2000 });
    }).toPass();
    const pack = rowOf(page, packName);
    await expect(pack).toContainText("1 Strp = 10 Tab");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.01/list-${info.project.name}.png`,
      fullPage: true,
    });

    // The base unit is in use: no "multiple" option when editing it, and delete is refused.
    const base = rowOf(page, baseName);
    await base.getByRole("button", { name: /^Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit unit" });
    await expect(edit.getByLabel("Add as multiple of other unit")).toHaveCount(0);
    await edit.getByRole("button", { name: "Close" }).click();
    await base.getByRole("button", { name: /^Delete/ }).click();
    const confirm = page.getByRole("dialog", { name: "Delete" });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(confirm.getByRole("alert")).toHaveText(
      "This unit is in use and cannot be deleted.",
    );
    await confirm.getByRole("button", { name: "Cancel" }).click();

    // Edit the multiple, then delete both.
    await pack.getByRole("button", { name: /^Edit/ }).click();
    await edit.getByLabel(/^Times base unit/).fill("15");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Unit saved.");
    // The list keeps its search after an edit and after a delete.
    await expect(page).toHaveURL(new RegExp(`/units\\?(.*&)?q=${tag}&saved=updated$`));
    await expect(pack).toContainText("1 Strp = 15 Tab");
    for (const row of [pack, base]) {
      await row.getByRole("button", { name: /^Delete/ }).click();
      await confirm.getByRole("button", { name: "Delete" }).click();
      await expect(page.getByRole("status")).toHaveText("Unit deleted.");
      await expect(page).toHaveURL(new RegExp(`/units\\?(.*&)?q=${tag}&deleted=1$`));
    }
    await expect(rowOf(page, tag)).toHaveCount(0);
  });

  test("cashier has no access", async ({ page }) => {
    await signIn(page, "cashier");
    await page.goto("/units");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/units")).status()).toBe(403);
  });
});
