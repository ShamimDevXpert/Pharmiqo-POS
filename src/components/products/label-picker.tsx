"use client";

import { Eye, Plus, Search, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import {
  LABEL_FIELDS,
  LABEL_LAYOUT_IDS,
  findLabelLayout,
  LABEL_LAYOUTS,
  labelRequestQuery,
  MAX_LABEL_PRODUCTS,
  MAX_LABELS,
  MAX_LABELS_PER_PRODUCT,
  pagesNeeded,
  perPage,
  type LabelField,
  type LabelSetup,
} from "@/lib/labels";
import { formatTaka } from "@/lib/money";
import { productLabel } from "@/lib/products";
import type { ProductHit } from "@/server/domain/products";

/** A batch a row can print the expiry date and lot of (D54). */
export type BatchOption = {
  id: string;
  lotNumber: string | null;
  expiryDate: string | null;
  quantity: number;
};
export type LabelRow = { product: ProductHit; batchId: string; quantity: string };
type Row = LabelRow & { key: number };

const displayDate = (iso: string) => iso.split("-").reverse().join("-");
/** "LOT A12 · EXP 03-01-2027 · 15 left" */
function batchText(b: BatchOption, unit: string): string {
  return [
    b.lotNumber ? t("labels.batch.lot", { lot: b.lotNumber }) : t("labels.batch.noLot"),
    b.expiryDate
      ? t("labels.batch.exp", { date: displayDate(b.expiryDate) })
      : t("labels.batch.noExp"),
    ...(b.quantity > 0 ? [t("labels.batch.left", { n: String(b.quantity), unit })] : []),
  ].join(" · ");
}

const wholeIn = (v: string, min: number, max: number): number | null => {
  const s = v.trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
};

const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5";
const heading = "text-lg font-semibold text-navy";
const field =
  "h-9 rounded-md border border-line bg-white px-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** Print Labels: pick products (by search or scan), numbers, what to show and the sticker. */
export function LabelPicker(props: {
  initialRows: LabelRow[];
  /** Batch choices per product id; empty when the user may not see stock. */
  initialBatches: Record<string, BatchOption[]>;
  canBatch: boolean;
  /** The business's own stickers and the one a new request starts with. */
  setup: LabelSetup;
  initialLayout: string;
  initialFields: LabelField[];
  initialStart: number;
}) {
  const router = useRouter();
  const uid = useId();
  const nextKey = useRef(props.initialRows.length);
  const [rows, setRows] = useState<Row[]>(() => props.initialRows.map((r, key) => ({ ...r, key })));
  const [batches, setBatches] = useState(props.initialBatches);
  const [layoutId, setLayoutId] = useState(props.initialLayout);
  const [fields, setFields] = useState<LabelField[]>(props.initialFields);
  const [start, setStart] = useState(String(props.initialStart));
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<ProductHit[] | null>(null);
  const [status, setStatus] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  // The page only offers stickers that exist, so the fallback is never seen.
  const layout = findLabelLayout(layoutId, props.setup.own) ?? LABEL_LAYOUTS["roll-38x25"];
  const counts = rows.map((r) => wholeIn(r.quantity, 1, MAX_LABELS_PER_PRODUCT));
  const total = counts.reduce<number>((n, c) => n + (c ?? 0), 0);
  const startN = layout.kind === "sheet" ? wholeIn(start, 1, perPage(layout)) : 1;
  const formError =
    rows.length === 0 ? t("labels.err.none") : total > MAX_LABELS ? t("labels.err.total") : null;
  const valid = !formError && counts.every((c) => c !== null) && startN !== null;

  /** Batches with stock at the user's locations, first to expire first. */
  async function loadBatches(productId: string) {
    if (!props.canBatch || batches[productId]) return;
    try {
      const res = await fetch(`/api/v1/products/${productId}/stock`);
      if (!res.ok) return;
      const { batches: list } = (await res.json()) as { batches: BatchOption[] };
      // The same batch can lie at two locations: one choice, with the stock of both.
      const byId = new Map<string, BatchOption>();
      for (const b of list) {
        const seen = byId.get(b.id);
        byId.set(b.id, {
          id: b.id,
          lotNumber: b.lotNumber,
          expiryDate: b.expiryDate,
          quantity: (seen?.quantity ?? 0) + b.quantity,
        });
      }
      setBatches((prev) => ({ ...prev, [productId]: [...byId.values()] }));
    } catch {
      // Without the list the row simply prints no expiry date.
    }
  }

  /** Batches of the row's product that no other row uses. */
  const freeBatches = (row: Row) =>
    (batches[row.product.id] ?? []).filter(
      (b) => !rows.some((r) => r.key !== row.key && r.batchId === b.id),
    );

  function addBatchRow(row: Row) {
    const free = freeBatches(row).filter((b) => b.id !== row.batchId);
    if (!free.length) return;
    if (rows.length >= MAX_LABEL_PRODUCTS) {
      setStatus(t("labels.err.products"));
      return;
    }
    const added: Row = {
      key: nextKey.current++,
      product: row.product,
      batchId: free[0]!.id,
      quantity: "1",
    };
    setRows((prev) => {
      // Directly under the product's last row.
      const last = prev.findLastIndex((r) => r.product.id === row.product.id);
      return [...prev.slice(0, last + 1), added, ...prev.slice(last + 1)];
    });
  }

  function add(p: ProductHit) {
    const existing = rows.find((r) => r.product.id === p.id);
    if (!existing && rows.length >= MAX_LABEL_PRODUCTS) {
      setStatus(t("labels.err.products"));
      return;
    }
    const key = existing ? existing.key : nextKey.current++;
    setRows((prev) =>
      existing
        ? prev.map((r) =>
            r.key === key ? { ...r, quantity: String((wholeIn(r.quantity, 0, 9999) ?? 0) + 1) } : r,
          )
        : [...prev, { key, product: p, batchId: "", quantity: "1" }],
    );
    void loadBatches(p.id);
    seq.current++; // drop any search still in flight
    setTerm("");
    setResults(null);
    setStatus(t("labels.search.added", { name: productLabel(p) }));
    searchRef.current?.focus();
  }

  async function search(text: string, pickExact: boolean) {
    const q = text.trim();
    const mine = ++seq.current;
    if (!q) {
      setResults(null);
      setStatus("");
      return;
    }
    try {
      const res = await fetch(`/api/v1/products/search?q=${encodeURIComponent(q)}&limit=10`);
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(String(res.status));
      const { items } = (await res.json()) as { items: ProductHit[] };
      if (mine !== seq.current) return;
      // A scanner types the code and presses Enter: an exact code adds the product at once.
      if (pickExact && items[0]?.exact) return add(items[0]);
      setResults(items);
      setStatus(
        items.length
          ? t("labels.search.found", { n: String(items.length) })
          : t("labels.search.none"),
      );
    } catch {
      if (mine !== seq.current) return;
      setResults(null);
      setStatus(t("users.genericError"));
    }
  }

  // Search as the user types, after a short pause.
  useEffect(() => {
    if (!term.trim()) return;
    const timer = setTimeout(() => void search(term, false), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `search` only reads refs and setters
  }, [term]);

  function preview(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    if (!valid) {
      const bad = counts.findIndex((c) => c === null);
      const id = bad >= 0 ? `${uid}-n-${rows[bad]!.key}` : `${uid}-start`;
      document.getElementById(id)?.focus();
      return;
    }
    const query = labelRequestQuery(
      {
        items: rows.map((r, i) => ({
          id: r.product.id,
          quantity: counts[i]!,
          ...(r.batchId ? { batchId: r.batchId } : {}),
        })),
        layout: layoutId,
        fields,
        start: startN!,
      },
      props.setup.preset,
    );
    router.push(`/products/labels/preview?${query}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <section className={`${card} border-t-4 border-t-brand-blue`}>
        <h2 className={heading}>{t("labels.add.heading")}</h2>
        <form
          role="search"
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search(term, true);
          }}
        >
          <label className="sr-only" htmlFor={`${uid}-q`}>
            {t("labels.search.label")}
          </label>
          <input
            id={`${uid}-q`}
            ref={searchRef}
            type="search"
            autoComplete="off"
            maxLength={100}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              if (!e.target.value.trim()) {
                seq.current++;
                setResults(null);
                setStatus("");
              }
            }}
            placeholder={t("labels.search.placeholder")}
            className={`${field} h-10 min-w-0 flex-1 px-3`}
          />
          <button
            type="submit"
            className="flex h-10 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-semibold text-white"
          >
            <Search aria-hidden className="size-4" />
            {t("common.search")}
          </button>
        </form>
        <p role="status" className="mt-2 min-h-5 text-sm text-muted">
          {status}
        </p>
        {results && results.length > 0 && (
          <ul
            aria-label={t("labels.search.results")}
            className="mt-1 divide-y divide-line/70 rounded-md border border-line"
          >
            {results.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => add(p)}
                  aria-label={t("labels.search.add", { name: productLabel(p) })}
                  className="flex w-full flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-left text-sm hover:bg-blue-50"
                >
                  <span>
                    <span className="font-medium">{productLabel(p)}</span>
                    {p.genericName && <span className="text-muted"> · {p.genericName}</span>}
                  </span>
                  <span className="text-xs text-muted tabular-nums">
                    {p.sku} · {formatTaka(p.sellingPrice)} / {p.unitShortName}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form onSubmit={preview} noValidate className="flex flex-col gap-4">
        <section className={card}>
          <h2 className={heading}>{t("labels.list.heading")}</h2>
          <div id="labels-table" className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  <th scope="col" className="px-1.5 py-2.5 font-semibold sm:px-3">
                    {t("labels.col.product")}
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 font-semibold sm:table-cell">
                    {t("products.col.sku")}
                  </th>
                  <th
                    scope="col"
                    className="hidden px-3 py-2.5 text-right font-semibold sm:table-cell"
                  >
                    {t("products.col.sellingPrice")}
                  </th>
                  <th scope="col" className="px-1.5 py-2.5 text-right font-semibold sm:px-3">
                    {t("labels.col.count")}
                  </th>
                  <th scope="col" className="w-10 px-1.5 py-2.5 sm:px-3">
                    <span className="sr-only">{t("common.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-muted">
                      {t("labels.empty")}
                    </td>
                  </tr>
                )}
                {rows.map((r, i) => {
                  const name = productLabel(r.product);
                  const bad = submitted && counts[i] === null;
                  const inputId = `${uid}-n-${r.key}`;
                  const options = batches[r.product.id] ?? [];
                  const free = freeBatches(r);
                  const chosen = options.find((b) => b.id === r.batchId);
                  // Two rows of one product are told apart by their batch.
                  const rowName = chosen
                    ? `${name}, ${batchText({ ...chosen, quantity: 0 }, r.product.unitShortName)}`
                    : name;
                  return (
                    <tr key={r.key} className="border-b border-line/70 odd:bg-slate-50/60">
                      <td data-col="name" className="px-1.5 py-2.5 align-top sm:px-3">
                        <span className="font-medium">{name}</span>
                        <span className="block text-xs text-muted tabular-nums sm:hidden">
                          {r.product.sku} · {formatTaka(r.product.sellingPrice)}
                        </span>
                        {options.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <select
                              aria-label={t("labels.batch.of", { name })}
                              value={r.batchId}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((x) =>
                                    x.key === r.key ? { ...x, batchId: e.target.value } : x,
                                  ),
                                )
                              }
                              className={`${field} w-36 text-xs sm:w-72`}
                            >
                              <option value="">{t("labels.batch.none")}</option>
                              {options.map((b) => (
                                <option key={b.id} value={b.id} disabled={!free.includes(b)}>
                                  {batchText(b, r.product.unitShortName)}
                                </option>
                              ))}
                            </select>
                            {free.some((b) => b.id !== r.batchId) &&
                              rows.findLast((x) => x.product.id === r.product.id) === r && (
                                <button
                                  type="button"
                                  onClick={() => addBatchRow(r)}
                                  aria-label={t("labels.batch.another", { name })}
                                  className="flex h-9 items-center gap-1 rounded-md border border-line bg-white px-2 text-xs hover:bg-slate-50"
                                >
                                  <Plus aria-hidden className="size-3.5" />
                                  {t("labels.batch.anotherShort")}
                                </button>
                              )}
                          </div>
                        )}
                      </td>
                      <td className="hidden px-3 py-2.5 align-top whitespace-nowrap tabular-nums sm:table-cell">
                        {r.product.sku}
                      </td>
                      <td className="hidden px-3 py-2.5 text-right align-top tabular-nums sm:table-cell">
                        {formatTaka(r.product.sellingPrice)}
                      </td>
                      <td className="px-1.5 py-2 text-right align-top sm:px-3">
                        <input
                          id={inputId}
                          aria-label={t("labels.countOf", { name: rowName })}
                          aria-invalid={bad ? true : undefined}
                          aria-describedby={bad ? `${inputId}-err` : undefined}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={4}
                          value={r.quantity}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((x) =>
                                x.key === r.key ? { ...x, quantity: e.target.value } : x,
                              ),
                            )
                          }
                          className={`${field} w-20 text-right tabular-nums`}
                        />
                        {bad && (
                          <p id={`${inputId}-err`} className="mt-1 text-xs text-danger">
                            {t("labels.err.count")}
                          </p>
                        )}
                      </td>
                      <td className="px-1.5 py-2 text-right align-top sm:px-3">
                        <button
                          type="button"
                          aria-label={t("labels.remove", { name: rowName })}
                          onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                          className="grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-red-50"
                        >
                          <Trash2 aria-hidden className="size-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <fieldset className={card}>
            <legend className="sr-only">{t("labels.show.heading")}</legend>
            <h2 aria-hidden className={heading}>
              {t("labels.show.heading")}
            </h2>
            <div className="mt-3 grid gap-2 text-sm">
              {LABEL_FIELDS.map((f) => (
                <label key={f} className="flex min-h-9 items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={fields.includes(f)}
                    onChange={(e) =>
                      setFields((prev) =>
                        e.target.checked ? [...prev, f] : prev.filter((x) => x !== f),
                      )
                    }
                  />
                  {t(`labels.show.${f}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <section className={card}>
            <h2 className={heading}>{t("labels.layout.heading")}</h2>
            <div className="mt-3 grid gap-3 text-sm">
              <label className="grid gap-1" htmlFor={`${uid}-layout`}>
                <span className="font-medium">{t("labels.layout.label")}</span>
                <select
                  id={`${uid}-layout`}
                  value={layoutId}
                  onChange={(e) => setLayoutId(e.target.value)}
                  className={`${field} w-full`}
                >
                  {LABEL_LAYOUT_IDS.map((id) => (
                    <option key={id} value={id}>
                      {t(`labels.layout.${id}`)}
                    </option>
                  ))}
                  {props.setup.own.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              {layout.kind === "sheet" && (
                <div className="grid gap-1">
                  <label className="font-medium" htmlFor={`${uid}-start`}>
                    {t("labels.start.label")}
                  </label>
                  <input
                    id={`${uid}-start`}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={3}
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                    aria-invalid={submitted && startN === null ? true : undefined}
                    aria-describedby={`${uid}-start-hint`}
                    className={`${field} w-24 tabular-nums`}
                  />
                  <p
                    id={`${uid}-start-hint`}
                    className={`text-xs ${submitted && startN === null ? "text-danger" : "text-muted"}`}
                  >
                    {t("labels.start.hint", { n: String(perPage(layout)) })}
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {submitted && formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <p aria-live="polite" className="text-sm text-muted tabular-nums">
            {layout.kind === "sheet"
              ? t("labels.total.sheet", {
                  labels: String(total),
                  pages: String(pagesNeeded(layout, total, startN ?? 1)),
                })
              : t("labels.total.roll", { labels: String(total) })}
          </p>
          <button
            type="submit"
            className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800"
          >
            <Eye aria-hidden className="size-4" />
            {t("labels.preview")}
          </button>
        </div>
      </form>
    </div>
  );
}
