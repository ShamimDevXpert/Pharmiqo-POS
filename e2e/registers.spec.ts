import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";
import { dhakaToday, openNav, signIn } from "./helpers";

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
const shot = (name: string, project: string) => `qa-artifacts/M05.01/${name}-${project}.png`;
const NO: Record<string, number> = {
  "desktop-1366": 1,
  "desktop-1920": 2,
  "tablet-768": 3,
  "phone-360": 4,
};

type Current = { register: { id: string; expectedCash: number } | null };
/** A run that failed half way can leave a register open: close it so this run starts clean. */
async function closeLeftOver(page: Page, origin: string) {
  const { register } = (await (
    await page.request.get("/api/v1/registers/current")
  ).json()) as Current;
  if (!register) return;
  const res = await page.request.post(`/api/v1/registers/${register.id}/close`, {
    data: { countedCash: "0", cardSlips: "0", cheques: "0", note: "left open by an earlier run" },
    headers: { origin },
  });
  expect(res.status()).toBe(200);
}
async function signedIn(browser: Browser, username: string) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto("/sign-in");
  await page.getByLabel("Username or e-mail").fill(username);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return { context, page };
}
const figure = (page: Page, key: string) => page.locator(`#register-cash [data-figure="${key}"]`);

test.describe("cash register (M05.01)", () => {
  test("a cashier opens the register, counts the drawer and closes it", async ({
    page,
    baseURL,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const isDesktop = project.startsWith("desktop");
    const n = NO[project]!;
    await signIn(page, "cashier");
    await closeLeftOver(page, baseURL!);

    await openNav(page, "Sell", "Cash Register", isDesktop);
    await expect(page).toHaveURL(/\/registers\/current$/);
    await expect(page.getByRole("heading", { name: "Open the register" })).toBeVisible();
    await expect(page.getByLabel("Business Location")).toHaveValue(/.+/);
    const cash = page.getByLabel("Cash in hand");
    const open = page.getByRole("button", { name: "Open register" });

    // Nothing typed, then a negative amount: the field says what is wrong and keeps the focus.
    await open.click();
    await expect(page.getByText("Enter the cash in the drawer")).toBeVisible();
    await expect(cash).toBeFocused();
    await expect(cash).toHaveAttribute("aria-invalid", "true");
    await cash.fill("-5");
    await open.click();
    await expect(
      page.getByText("Enter an amount from 0 to 99,999,999.99, at most 2 decimals"),
    ).toBeVisible();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("01-open-form", project), fullPage: true });

    const openingNote = `Float counted by e2e ${n}`;
    await cash.fill("1500.50");
    await page.getByLabel("Note").fill(openingNote);
    await open.click();
    await expect(page).toHaveURL(/\/registers\/current\?saved=opened$/);
    await expect(page.getByRole("status")).toHaveText("Register opened.");
    const details = page.getByRole("region", { name: /Register details/ });
    await expect(details.getByText("Open", { exact: true })).toBeVisible();
    await expect(details).toContainText(`Open since ${dhakaToday()}`);
    await expect(details).toContainText("Cashier Demo");
    await expect(details).toContainText(openingNote);
    await expect(figure(page, "opening")).toHaveText("৳1,500.50");
    await expect(figure(page, "expected")).toHaveText("৳1,500.50");
    await expect(figure(page, "counted")).toHaveCount(0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("02-open-register", project), fullPage: true });

    // One open register per user: a second one is refused and nothing changes.
    const { register } = (await (
      await page.request.get("/api/v1/registers/current")
    ).json()) as Current;
    expect(register!.expectedCash).toBe(150050);
    const me = (await (await page.request.get("/api/v1/me")).json()) as {
      branches: { id: string }[];
    };
    const second = await page.request.post("/api/v1/registers", {
      data: { branchId: me.branches[0]!.id, openingCash: "10" },
      headers: { origin: baseURL! },
    });
    expect(second.status()).toBe(409);
    expect(((await second.json()) as { error: { code: string } }).error.code).toBe("REGISTER_OPEN");
    // A reload does not repeat the notice's work: the same register is still shown.
    await page.goto("/registers/current");
    await expect(page.getByRole("status")).toHaveCount(0);
    await expect(figure(page, "opening")).toHaveText("৳1,500.50");

    // Closing: the difference is shown while the count is typed.
    await page.getByRole("button", { name: "Close register" }).click();
    const dialog = page.getByRole("dialog", { name: "Close the register" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-figure="expected"]')).toHaveText("৳1,500.50");
    const difference = dialog.locator('[data-figure="difference"]');
    await expect(difference).toHaveText("—");
    const counted = dialog.getByLabel("Cash counted in the drawer");
    const submit = dialog.getByRole("button", { name: "Close register" });
    await submit.click();
    await expect(dialog.getByText("Enter the cash you counted")).toBeVisible();
    await expect(counted).toBeFocused();
    await counted.fill("1500.51");
    await expect(difference).toHaveText("Over by ৳0.01");
    await counted.fill("1500.50");
    await expect(difference).toHaveText("Exact");
    await counted.fill("abc");
    await expect(difference).toHaveText("—");
    await counted.fill("1480.50");
    await expect(difference).toHaveText("Short by ৳20.00");
    await dialog.getByLabel("Total card slips").fill("x");
    await submit.click();
    await expect(dialog.getByText("Enter a whole number from 0 to 9999")).toBeVisible();
    await dialog.getByLabel("Total card slips").fill("2");
    await dialog.getByLabel("Total cheques").fill("1");
    const closingNote = `Twenty taka short, e2e ${n}`;
    // Cash is missing, so the note becomes the reason and must be filled in.
    await expect(dialog.getByLabel("Note")).toHaveCount(0);
    const reason = dialog.getByLabel("Reason for the shortage");
    await submit.click();
    await expect(dialog.getByText("Give the reason for the shortage")).toBeVisible();
    await expect(reason).toBeFocused();
    await expect(dialog).toBeVisible();
    await reason.fill(closingNote);
    await noSeriousA11y(page);
    await page.screenshot({ path: shot("03-close-dialog", project) });
    // Cancel keeps the register open.
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(figure(page, "counted")).toHaveCount(0);
    await page.getByRole("button", { name: "Close register" }).click();
    await expect(counted).toHaveValue("1480.50");
    await submit.click();

    await expect(page).toHaveURL(new RegExp(`/registers/${register!.id}\\?saved=closed$`));
    await expect(page.getByRole("status")).toHaveText("Register closed.");
    await expect(page.getByRole("heading", { name: "Register of Cashier Demo" })).toBeVisible();
    await expect(details.getByText("Closed", { exact: true }).first()).toBeVisible();
    await expect(details).toContainText(closingNote);
    await expect(details).toContainText(openingNote);
    await expect(figure(page, "opening")).toHaveText("৳1,500.50");
    await expect(figure(page, "expected")).toHaveText("৳1,500.50");
    await expect(figure(page, "counted")).toHaveText("৳1,480.50");
    await expect(figure(page, "difference")).toHaveText("Short by ৳20.00");
    await expect(figure(page, "cardSlips")).toHaveText("2");
    await expect(figure(page, "cheques")).toHaveText("1");
    await expect(page.getByRole("button", { name: "Close register" })).toHaveCount(0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("04-closed-register", project), fullPage: true });

    // Closed is final: closing again is refused and the figures stay.
    const again = await page.request.post(`/api/v1/registers/${register!.id}/close`, {
      data: { countedCash: "1500.50", cardSlips: "0", cheques: "0" },
      headers: { origin: baseURL! },
    });
    expect(again.status()).toBe(409);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe(
      "REGISTER_CLOSED",
    );
    await page.reload();
    await expect(figure(page, "counted")).toHaveText("৳1,480.50");

    // The next shift starts with a new register.
    await page.goto("/registers/current");
    await expect(page.getByRole("heading", { name: "Open the register" })).toBeVisible();

    // The cashier's list holds their own shifts only and has no user filter.
    await openNav(page, "Sell", "Registers", isDesktop);
    await expect(page).toHaveURL(/\/registers$/);
    await expect(page.getByText("Your shifts")).toBeVisible();
    await expect(page.getByLabel("User")).toHaveCount(0);
    const table = page.locator("#registers-table");
    const users = await table.locator('tbody td[data-col="user"]').allTextContents();
    expect(users.length).toBeGreaterThan(0);
    expect(new Set(users)).toEqual(new Set(["Cashier Demo"]));
    const mine = table.locator("tbody tr").filter({ hasText: "৳1,480.50" }).first();
    await expect(mine.locator('[data-col="difference"]')).toHaveText("Short by ৳20.00");
    await expect(mine.locator('[data-col="status"]')).toHaveText("Closed");
    await page.getByLabel("Status").selectOption("open");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/status=open/);
    await expect(table.getByText("No matching records")).toBeVisible();
    await page.getByLabel("Status").selectOption("closed");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/status=closed/);
    await expect(mine).toBeVisible();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: shot("05-own-list", project), fullPage: true });
    await mine.getByRole("link", { name: /View the register of Cashier Demo/ }).click();
    await expect(page).toHaveURL(new RegExp(`/registers/[0-9a-f-]{36}$`));
    await expect(figure(page, "counted")).toHaveText("৳1,480.50");
  });

  test("the owner sees every shift and closes another user's register", async ({
    page,
    baseURL,
    browser,
  }, info) => {
    test.slow();
    const project = info.project.name;
    const n = NO[project]!;
    // The Main Branch cashier starts a shift in a browser of their own.
    const other = await signedIn(browser, "main_cashier");
    await closeLeftOver(other.page, baseURL!);
    const mine = (await (await other.page.request.get("/api/v1/me")).json()) as {
      branches: { id: string; name: string }[];
    };
    expect(mine.branches.map((b) => b.name)).toEqual(["Main Branch"]);
    const opening = `${300 + n}.25`;
    const opened = await other.page.request.post("/api/v1/registers", {
      data: { branchId: mine.branches[0]!.id, openingCash: opening, note: "" },
      headers: { origin: baseURL! },
    });
    expect(opened.status()).toBe(201);
    const { id } = (await opened.json()) as { id: string };
    const shown = `৳${300 + n}.25`;

    await signIn(page, "owner");
    await page.goto("/registers");
    await expect(page.getByText("Every shift at your business locations")).toBeVisible();
    await page.getByLabel("User").selectOption({ label: "Main Cashier" });
    await page.getByLabel("Status").selectOption("open");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/status=open/);
    const table = page.locator("#registers-table");
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.locator('[data-col="user"]')).toHaveText("Main Cashier");
    await expect(rows.locator('[data-col="location"]')).toHaveText("Main Branch");
    await expect(rows.locator('[data-col="opening"]')).toHaveText(shown);
    await expect(rows.locator('[data-col="counted"]')).toHaveText("—");
    await expect(rows.locator('[data-col="status"]')).toHaveText("Open");
    // The wide table scrolls inside its own box; the page does not.
    await noPageOverflow(page);
    await noSeriousA11y(page);
    await page.screenshot({ path: shot("06-all-list", project), fullPage: true });

    await rows.getByRole("link", { name: /View the register of Main Cashier/ }).click();
    await expect(page).toHaveURL(new RegExp(`/registers/${id}$`));
    await expect(page.getByRole("heading", { name: "Register of Main Cashier" })).toBeVisible();
    await page.getByRole("button", { name: "Close register" }).click();
    const dialog = page.getByRole("dialog", { name: "Close the register" });
    await expect(dialog).toContainText("You are closing the register of Main Cashier.");
    await dialog.getByLabel("Cash counted in the drawer").fill(opening);
    await expect(dialog.locator('[data-figure="difference"]')).toHaveText("Exact");
    await page.screenshot({ path: shot("07-close-other", project) });
    await dialog.getByRole("button", { name: "Close register" }).click();
    await expect(page.getByRole("status")).toHaveText("Register closed.");
    const details = page.getByRole("region", { name: /Register details/ });
    await expect(details).toContainText("Closed by");
    await expect(details).toContainText("Owner Demo");
    await expect(figure(page, "difference")).toHaveText("Exact");
    await expect(figure(page, "counted")).toHaveText(shown);
    await noPageOverflow(page);

    // The cashier's own screen now offers a new shift, and their old one is read-only.
    await other.page.goto("/registers/current");
    await expect(other.page.getByRole("heading", { name: "Open the register" })).toBeVisible();
    await other.page.goto(`/registers/${id}`);
    await expect(figure(other.page, "counted")).toHaveText(shown);
    await expect(other.page.getByRole("button", { name: "Close register" })).toHaveCount(0);
    await other.context.close();

    // An id that is not a register.
    await page.goto("/registers/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "Cash register not found" })).toBeVisible();
    await page.goto("/registers/not-an-id");
    await expect(page.getByRole("heading", { name: "Cash register not found" })).toBeVisible();
  });

  test("staff without a location or without the permission cannot open a register", async ({
    page,
    baseURL,
    browser,
  }) => {
    await signIn(page, "unassigned");
    await page.goto("/registers/current");
    await expect(
      page.getByText("You are not assigned to a business location, so you cannot open a register."),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Open register" })).toHaveCount(0);
    await noSeriousA11y(page);

    const none = await signedIn(browser, "noaccess");
    await expect(
      none.page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("button", { name: "Sell" }),
    ).toHaveCount(0);
    for (const path of ["/registers/current", "/registers"]) {
      await none.page.goto(path);
      await expect(
        none.page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    const list = await none.page.request.get("/api/v1/registers");
    expect(list.status()).toBe(403);
    const open = await none.page.request.post("/api/v1/registers", {
      data: { branchId: "00000000-0000-4000-8000-000000000000", openingCash: "1" },
      headers: { origin: baseURL! },
    });
    expect(open.status()).toBe(403);
    await none.context.close();
  });
});
