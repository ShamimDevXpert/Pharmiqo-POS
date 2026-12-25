"use client";

import { t } from "@/lib/i18n";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <section
      role="alert"
      className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center"
    >
      <h1 className="text-lg font-semibold text-navy">{t("error.title")}</h1>
      <p className="mt-2 text-sm text-muted">{t("error.body")}</p>
      <button
        type="button"
        onClick={reset}
        className="mt-5 rounded-md bg-navy px-4 py-2 text-sm font-semibold text-white"
      >
        {t("error.retry")}
      </button>
    </section>
  );
}
