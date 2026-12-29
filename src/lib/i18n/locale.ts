import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";

export const LOCALES = ["en", "bn"] as const;
export type Locale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = "pharmiqo.locale";

export const toLocale = (value: string | null | undefined): Locale =>
  value === "bn" ? "bn" : "en";

/**
 * The language of this request or page (D107), so that `t()` needs no hook and no argument.
 * In the browser it is what the server rendered (`<html lang>`), so both always agree. On the
 * server it is the cookie of the request being answered. `cookies()` itself is asynchronous, so
 * the store behind it is read; that store is internal to Next.js: the version is pinned and
 * e2e/language.spec.ts fails when an upgrade moves it. Outside a request: English.
 */
export function currentLocale(): Locale {
  if (typeof document !== "undefined") return toLocale(document.documentElement.lang);
  const store = workUnitAsyncStorage.getStore();
  return store?.type === "request" ? toLocale(store.cookies.get(LOCALE_COOKIE)?.value) : "en";
}

/** A name in the language of the page: the Bangla one where it was entered. */
export const localName = (x: { name: string; nameBn: string | null }): string =>
  (currentLocale() === "bn" && x.nameBn) || x.name;
