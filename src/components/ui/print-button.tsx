"use client";

import { Printer } from "lucide-react";
import { t } from "@/lib/i18n";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50"
    >
      <Printer aria-hidden className="size-4" />
      {t("common.print")}
    </button>
  );
}
