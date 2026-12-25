import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("public entry page shows Pharmiqo brand, tagline and attribution", async ({ page }, info) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Pharmiqo POS");
  await expect(page.getByRole("img", { name: "Pharmiqo POS" })).toBeVisible();
  await expect(
    page.getByText("Smarter Pharmacy. Simpler Business.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Powered by Quantovest")).toBeVisible();

  // No horizontal page scroll at any target viewport.
  const overflow = await page.evaluate(
    (w) => document.documentElement.scrollWidth - w,
    page.viewportSize()!.width,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );

  await page.screenshot({
    path: `qa-artifacts/M01.01/entry-${info.project.name}.png`,
    fullPage: true,
  });
});

test("security headers are present and no framework banner leaks", async ({ request }) => {
  const res = await request.get("/");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
});

test("health endpoint reports the database", async ({ request }) => {
  const res = await request.get("/api/v1/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", db: "ok" });
});
