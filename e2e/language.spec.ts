import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./helpers";

// D107. This spec also guards `currentLocale()`, which reads a store inside Next.js.
const PHONE = (project: string) => project === "phone-360";

async function choose(page: Page, name: string, project: string) {
  if (PHONE(project)) {
    await page.getByRole("button", { name: /^(Account menu|অ্যাকাউন্ট মেনু)$/ }).click();
    await page.getByRole("menuitem", { name }).click();
  } else await page.getByRole("button", { name, exact: true }).click();
}

test("Bangla and back: server and browser texts agree, and the choice is kept", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.slow();
  const project = info.project.name;
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await signIn(page, "owner");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  try {
    await choose(page, "বাংলা", project);
    await expect(page.locator("html")).toHaveAttribute("lang", "bn");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("স্বাগতম, Owner Demo");
    // The name of the branch in Bangla, where it was entered.
    await expect(page.locator("#main")).toContainText("প্রধান শাখা");

    for (const [path, heading] of [
      ["/settings", "সেটিংস"],
      ["/products", "পণ্য"],
      ["/customers/new", "পরিচিতি যোগ করুন"],
      ["/purchases/new", "ক্রয় যোগ করুন"],
      ["/sales", "সব বিক্রয়"],
      ["/stock/expiry", "স্টকের মেয়াদ"],
      ["/roles/new", "ভূমিকা যোগ করুন"],
    ] as const) {
      // The HTML of the server is already Bangla, so nothing changes under the reader.
      expect(await (await page.request.get(path)).text()).toContain(heading);
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      expect(
        await page.evaluate(
          (w) => document.documentElement.scrollWidth - w,
          page.viewportSize()!.width,
        ),
        path,
      ).toBeLessThanOrEqual(0);
    }
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
      [],
    );
    await page.screenshot({ path: `qa-artifacts/P1/bangla-${project}.png` });

    // Another browser of the same person opens in Bangla too; another person's does not.
    const other = await browser.newContext({ baseURL, viewport: page.viewportSize() });
    const second = await other.newPage();
    await signIn(second, "owner");
    await expect(second.locator("html")).toHaveAttribute("lang", "bn");
    await other.close();
    const third = await browser.newContext({ baseURL, viewport: page.viewportSize() });
    const cashier = await third.newPage();
    await signIn(cashier, "cashier");
    await expect(cashier.locator("html")).toHaveAttribute("lang", "en");
    await third.close();

    await choose(page, "English", project);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add role");
    expect(problems).toEqual([]);
  } finally {
    // The other specs read English.
    await page.request.put("/api/v1/me/locale", {
      data: { locale: "en" },
      headers: { origin: baseURL! },
    });
  }
});
