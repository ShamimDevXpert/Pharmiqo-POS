"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { t } from "@/lib/i18n";
import { parseTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import { marginBp } from "@/lib/products";

export type PriceRow = {
  id: string;
  label: string;
  genericName: string | null;
  sku: string;
  unitShortName: string;
  updatedAt: string;
  /** Taka strings as loaded ("" = no purchase price). */
  purchasePrice: string;
  sellingPrice: string;
};
type Edit = { purchasePrice: string; sellingPrice: string };

function tryTaka(v: string): number | null {
  try {
    return v.trim() ? parseTaka(v) : null;
  } catch {
    return null;
  }
}
/** Same amount typed differently ("12" and "12.00") is not a change. */
const same = (a: string, b: string) =>
  a.trim() === b.trim() || (tryTaka(a) !== null && tryTaka(a) === tryTaka(b));

const inputCls =
  "h-9 w-[5.25rem] rounded-md border border-line bg-white px-2 text-right text-sm tabular-nums outline-none sm:w-28 focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** Update Price: edit the page's prices, then save them together (all or nothing). */
export function PriceEditor({ rows }: { rows: PriceRow[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const uid = useId();
  const initial = () =>
    Object.fromEntries(
      rows.map((r) => [r.id, { purchasePrice: r.purchasePrice, sellingPrice: r.sellingPrice }]),
    ) as Record<string, Edit>;
  const [edits, setEdits] = useState<Record<string, Edit>>(initial);
  // Error keys: "<id>.purchasePrice", "<id>.sellingPrice", "<id>" (whole row) and "form".
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const changed = rows.filter((r) => {
    const e = edits[r.id];
    return e && (!same(e.purchasePrice, r.purchasePrice) || !same(e.sellingPrice, r.sellingPrice));
  });
  const dirty = changed.length > 0;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = (id: string, field: keyof Edit, value: string) => {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id]!, [field]: value } }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[`${id}.${field}`];
      delete next[id];
      if (Object.keys(next).every((k) => k === "form")) delete next.form;
      return next;
    });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!dirty) return;
    setBusy(true);
    setErrors({});
    const sent = changed;
    try {
      const res = await fetch("/api/v1/products/prices", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: sent.map((r) => ({
            id: r.id,
            expectedUpdatedAt: r.updatedAt,
            purchasePrice: edits[r.id]!.purchasePrice,
            sellingPrice: edits[r.id]!.sellingPrice,
          })),
        }),
      });
      if (res.ok) {
        const out = (await res.json()) as { updated: number };
        // The server re-renders with new prices and timestamps (the editor is re-keyed on them)
        // and shows the notice; `saved` is not carried by the page's own links.
        const next = new URLSearchParams(params);
        next.set("saved", String(out.updated));
        router.replace(`${pathname}?${next.toString()}`, { scroll: false });
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        error?: { message?: string; details?: unknown };
      } | null;
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      const next: Record<string, string> = {};
      for (const d of list) {
        // "items.3.sellingPrice" or "items.3": map the index back to the product.
        const [, index, field] = (d.path ?? "").split(".");
        const row = sent[Number(index)];
        if (!row) continue;
        const key = field ? `${row.id}.${field}` : row.id;
        if (!next[key]) next[key] = d.message ?? "";
      }
      next.form =
        res.status === 422 && list.length
          ? t("contacts.formErrors")
          : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form" && k.includes("."));
      if (first) document.getElementById(`${uid}-${first}`)?.focus();
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate>
      {errors.form && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
        </p>
      )}
      <div id="prices-table" className="overflow-x-auto">
        <table className="w-full border-collapse text-sm sm:min-w-[760px]">
          <thead>
            <tr className="border-b border-line text-left">
              <th scope="col" className="px-1.5 py-2.5 font-semibold sm:px-3">
                {t("products.col.name")}
              </th>
              <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">
                {t("products.col.sku")}
              </th>
              <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">
                {t("products.col.unit")}
              </th>
              <th scope="col" className="px-1.5 py-2.5 text-right font-semibold sm:px-3">
                {t("prices.col.purchase")}
              </th>
              <th scope="col" className="px-1.5 py-2.5 text-right font-semibold sm:px-3">
                {t("prices.col.selling")}
              </th>
              <th scope="col" className="hidden px-3 py-2.5 text-right font-semibold sm:table-cell">
                {t("products.field.margin")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-muted">
                  {t("common.noRows")}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const e = edits[r.id] ?? r;
              const isChanged = changed.includes(r);
              const selling = tryTaka(e.sellingPrice);
              const margin =
                selling !== null && selling > 0
                  ? marginBp(tryTaka(e.purchasePrice), selling)
                  : null;
              const cell = (field: keyof Edit, label: string) => {
                const key = `${r.id}.${field}`;
                return (
                  <td className="px-1.5 py-2 text-right align-top sm:px-3">
                    <input
                      id={`${uid}-${key}`}
                      aria-label={label}
                      aria-invalid={errors[key] ? true : undefined}
                      aria-describedby={errors[key] ? `${uid}-${key}-err` : undefined}
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={16}
                      value={e[field]}
                      onChange={(ev) => set(r.id, field, ev.target.value)}
                      className={inputCls}
                    />
                    {errors[key] && (
                      <p id={`${uid}-${key}-err`} className="mt-1 text-xs text-danger">
                        {errors[key]}
                      </p>
                    )}
                  </td>
                );
              };
              return (
                <tr
                  key={r.id}
                  data-changed={isChanged ? "true" : undefined}
                  className={`border-b border-line/70 ${isChanged ? "bg-amber-50" : "odd:bg-slate-50/60"}`}
                >
                  <td data-col="name" className="px-1.5 py-2.5 align-top sm:px-3">
                    <span className="font-medium">{r.label}</span>
                    {r.genericName && (
                      <span className="block text-xs text-muted">{r.genericName}</span>
                    )}
                    {/* Phones: the hidden columns are folded under the name. */}
                    <span className="block text-xs text-muted tabular-nums sm:hidden">
                      {r.sku} · {r.unitShortName}
                      {margin !== null && ` · ${formatPercentBp(margin)} %`}
                    </span>
                    {errors[r.id] && (
                      <span role="alert" className="mt-1 block text-xs text-danger">
                        {errors[r.id]}
                      </span>
                    )}
                  </td>
                  <td className="hidden px-3 py-2.5 align-top whitespace-nowrap tabular-nums sm:table-cell">
                    {r.sku}
                  </td>
                  <td className="hidden px-3 py-2.5 align-top sm:table-cell">{r.unitShortName}</td>
                  {cell("purchasePrice", t("prices.purchaseOf", { name: r.label }))}
                  {cell("sellingPrice", t("prices.sellingOf", { name: r.label }))}
                  <td
                    className={`hidden px-3 py-2.5 text-right align-top tabular-nums sm:table-cell ${margin !== null && margin < 0 ? "font-semibold text-danger" : ""}`}
                  >
                    {margin === null ? "—" : `${formatPercentBp(margin)} %`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <p aria-live="polite" className="text-sm text-muted">
          {dirty ? t("prices.changed", { n: String(changed.length) }) : t("prices.noneChanged")}
        </p>
        <button
          type="button"
          disabled={!dirty || busy}
          onClick={() => {
            setEdits(initial());
            setErrors({});
          }}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm disabled:opacity-50"
        >
          {t("prices.reset")}
        </button>
        <button
          type="submit"
          disabled={!dirty || busy}
          className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          {busy ? t("common.saving") : t("prices.save")}
        </button>
      </div>
    </form>
  );
}
