"use client";

import { Columns3 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { t } from "@/lib/i18n";

/**
 * Column visibility for a server-rendered table: cells carry data-col="key"; hidden keys are kept
 * in localStorage per table and applied with a scoped <style> rule.
 */
export function ColumnVisibility(props: {
  tableId: string;
  columns: { key: string; label: string }[];
}) {
  const storageKey = `pharmiqo.cols.${props.tableId}`;
  const raw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("pharmiqo-cols", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("pharmiqo-cols", cb);
      };
    },
    () => localStorage.getItem(storageKey) ?? "",
    () => "",
  );
  const hidden = new Set(raw ? raw.split(",") : []);

  function toggle(key: string) {
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    localStorage.setItem(storageKey, [...next].join(","));
    window.dispatchEvent(new Event("pharmiqo-cols"));
  }

  const css = [...hidden]
    .filter((k) => /^[a-z]+$/.test(k))
    .map((k) => `#${props.tableId} [data-col="${k}"]{display:none}`)
    .join("");

  return (
    <details className="relative">
      <summary className="flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50">
        <Columns3 aria-hidden className="size-4" />
        {t("common.columns")}
      </summary>
      <fieldset className="absolute z-20 mt-1 w-48 rounded-md border border-line bg-white p-2 shadow-lg">
        <legend className="sr-only">{t("common.columns")}</legend>
        {props.columns.map((c) => (
          <label
            key={c.key}
            className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50"
          >
            <input
              type="checkbox"
              checked={!hidden.has(c.key)}
              onChange={() => toggle(c.key)}
              className="size-4 accent-brand-blue"
            />
            {c.label}
          </label>
        ))}
      </fieldset>
      {css && <style>{css}</style>}
    </details>
  );
}
