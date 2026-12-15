import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(
    (w) => document.documentElement.scrollWidth - w,
    page.viewportSize()!.width,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("dashboard sales overview", () => {
  test("owner sees today's KPIs, the 7-day chart table and latest sales", async ({
    page,
  }, info) => {
    await signIn(page, "owner");
    const kpis = page.getByRole("region", { name: /^Today at / });
    for (const label of [
      "Today's sales",
      "Invoices today",
      "Paid on today's invoices",
      "Due on today's invoices",
    ]) {
      await expect(kpis.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(kpis.locator('[data-kpi="sales"]')).toContainText("৳");

    const week = page.getByRole("region", { name: "Sales, last 7 days" });
    // One table row per day, read by screen readers in place of the bars.
    await expect(week.locator("table tbody tr")).toHaveCount(7);

    const recent = page.getByRole("region", { name: "Latest sales" });
    await expect(recent.getByRole("link", { name: "Open the sales list" })).toHaveAttribute(
      "href",
      "/sales",
    );

    const actions = page.getByRole("navigation", { name: "Quick actions" });
    await expect(actions.getByRole("link", { name: "Open POS" })).toHaveAttribute("href", "/pos");

    await noOverflow(page);
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );
    await page.screenshot({
      path: `qa-artifacts/dashboard/dashboard-${info.project.name}.png`,
      fullPage: true,
    });
  });

  test("cashier is told the figures count only their own sales", async ({ page }) => {
    await signIn(page, "cashier");
    await expect(page.getByText("Figures count only the sales you made.")).toBeVisible();
    const actions = page.getByRole("navigation", { name: "Quick actions" });
    await expect(actions.getByRole("link", { name: "Add purchase" })).toHaveCount(0);
  });
});

test("landing page sections link from the header and keep one staff sign-in", async ({
  page,
}, info) => {
  await page.goto("/");
  for (const name of [
    "From the supplier's invoice to the customer's receipt",
    "How a day runs",
    "Made for pharmacies in Bangladesh",
  ]) {
    await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Staff sign in" })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Sign in to Pharmiqo" })).toHaveAttribute(
    "href",
    "/sign-in",
  );
  await noOverflow(page);
  await page.screenshot({
    path: `qa-artifacts/dashboard/landing-${info.project.name}.png`,
    fullPage: true,
  });
});
