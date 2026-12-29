import { expect, type Page } from "@playwright/test";
import { E2E_PASSWORD } from "./fixtures";

export async function signIn(page: Page, username: string) {
  await page.goto("/sign-in");
  await page.getByLabel("Username or e-mail").fill(username);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

/** Today's date in Asia/Dhaka as DD-MM-YYYY, computed independently of the app code. */
export function dhakaToday(): string {
  const d = new Date(Date.now() + 6 * 60 * 60 * 1000); // UTC+6, no DST
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${dd}-${mm}-${d.getUTCFullYear()}`;
}

/** Open a sidebar page that lives inside a collapsible group (opens the mobile drawer if needed). */
export async function openNav(page: Page, group: string, link: string, isDesktop: boolean) {
  if (!isDesktop) await page.getByRole("button", { name: "Open menu" }).click();
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  const toggle = nav.getByRole("button", { name: group });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await nav.getByRole("link", { name: link }).click();
}

export async function chooseLanguage(page: Page, name: string, project: string) {
  if (project === "phone-360") {
    await page.getByRole("button", { name: /^(Account menu|অ্যাকাউন্ট মেনু)$/ }).click();
    await page.getByRole("menuitem", { name }).click();
  } else await page.getByRole("button", { name, exact: true }).click();
}
