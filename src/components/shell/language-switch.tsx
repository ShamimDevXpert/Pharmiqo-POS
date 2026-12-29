"use client";

import { Languages } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { currentLocale, LOCALE_COOKIE, type Locale } from "@/lib/i18n/locale";

const NAMES: Record<Locale, string> = { en: "English", bn: "বাংলা" };

/** Offers the other language by its own name. The page reloads: every text comes from the server. */
export function LanguageSwitch({ className, role }: { className: string; role?: "menuitem" }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const other: Locale = currentLocale() === "bn" ? "en" : "bn";

  async function change() {
    setBusy(true);
    setFailed(false);
    const res = await fetch("/api/v1/me/locale", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ locale: other }),
    }).catch(() => null);
    if (res?.ok) return window.location.reload();
    setBusy(false);
    setFailed(true);
  }

  return (
    <>
      <button
        type="button"
        role={role}
        onClick={change}
        disabled={busy}
        lang={other}
        title={t("shell.language")}
        className={className}
      >
        <Languages aria-hidden className="size-4 shrink-0" />
        {NAMES[other]}
      </button>
      {failed && (
        <span
          role="alert"
          className="absolute top-16 right-4 rounded-md bg-red-50 px-3 py-2 text-sm text-danger shadow"
        >
          {t("shell.language.failed")}
        </span>
      )}
    </>
  );
}

/** On a browser that does not know the user's language yet: remember it and load the page in it. */
export function LanguageSync({ locale }: { locale: Locale }) {
  useEffect(() => {
    if (currentLocale() === locale) return;
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; samesite=lax; max-age=${60 * 60 * 24 * 365}`;
    window.location.reload();
  }, [locale]);
  return null;
}
