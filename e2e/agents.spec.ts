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

test.describe("sales commission agents (M02.03)", () => {
  test("owner adds, edits, exports and deletes an agent", async ({ page }, info) => {
    const tag = info.project.name.replace(/-/g, "_");
    const first = `Hasan ${tag}`;
    await signIn(page, "owner");
    await openNav(page, "User Management", "Sales Commission Agents", isDesktop(info.project.name));
    await expect(page).toHaveURL(/\/agents$/);
    await expect(page.getByRole("heading", { name: "Sales Commission Agents" })).toBeVisible();
    if (isDesktop(info.project.name)) {
      // Group is expanded and the current page is marked.
      await expect(
        page
          .getByRole("navigation", { name: "Main navigation" })
          .getByRole("link", { name: "Sales Commission Agents" }),
      ).toHaveAttribute("aria-current", "page");
    }

    // Add via modal: invalid first, then valid.
    await page.getByRole("button", { name: "Add" }).click();
    const dialog = page.getByRole("dialog", { name: "Add sales commission agent" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Prefix")).toBeFocused(); // first field gets focus
    await dialog.getByLabel("Contact number").fill("123");
    await dialog.getByLabel("Sales commission percentage (%)").fill("150");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByText("First name is required")).toBeVisible();
    await expect(dialog.getByText("Enter a Bangladesh phone like 01712345678")).toBeVisible();
    await expect(
      dialog.getByText("Commission must be 0–100 with at most 2 decimals"),
    ).toBeVisible();
    await noSeriousA11y(page);
    await page.screenshot({ path: `qa-artifacts/M02.03/dialog-${info.project.name}.png` });
    await dialog.getByLabel("Prefix").fill("Md.");
    await dialog.getByLabel("First name").fill(first);
    await dialog.getByLabel("Contact number").fill("01700112233");
    await dialog.getByLabel("Address").fill("Dhaka");
    await dialog.getByLabel("Sales commission percentage (%)").fill("5");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Agent added.");
    const row = page.locator("#agents-table tbody tr", { hasText: first });
    await expect(row).toContainText("01700112233");
    await expect(row).toContainText("5.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M02.03/list-${info.project.name}.png`,
      fullPage: true,
    });

    // Edit commission.
    await row.getByRole("button", { name: /^Edit/ }).click();
    const edit = page.getByRole("dialog", { name: "Edit sales commission agent" });
    await edit.getByLabel("Sales commission percentage (%)").fill("7.5");
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Changes saved.");
    await expect(row).toContainText("7.50");

    // Excel export is a real xlsx (zip) file.
    const [xlsx] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "Export to Excel" }).click(),
    ]);
    expect(xlsx.suggestedFilename()).toMatch(/^sales-commission-agents-\d{4}-\d{2}-\d{2}\.xlsx$/);
    const chunks: Buffer[] = [];
    for await (const c of await xlsx.createReadStream()) chunks.push(c as Buffer);
    expect([...Buffer.concat(chunks).subarray(0, 2)]).toEqual([0x50, 0x4b]);

    // Delete with confirmation.
    await row.getByRole("button", { name: /^Delete/ }).click();
    const confirm = page.getByRole("dialog", { name: "Delete" });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toHaveText("Agent deleted.");
    await expect(page.locator("#agents-table tbody tr", { hasText: first })).toHaveCount(0);
  });

  test("cashier has no access", async ({ page }) => {
    await signIn(page, "cashier");
    await page.goto("/agents");
    await expect(
      page.getByRole("heading", { name: "You don't have access to this page" }),
    ).toBeVisible();
    expect((await page.request.get("/api/v1/agents")).status()).toBe(403);
  });
});
