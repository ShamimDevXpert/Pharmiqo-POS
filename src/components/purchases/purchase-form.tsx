"use client";

import { Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { chargeRows } from "@/components/sales/charge-rows";
import { parseDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka, parseTaka } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";
import { formatPercentBp, parsePercentBp } from "@/lib/percent";
import { productLabel } from "@/lib/products";
import {
  MAX_PURCHASE_LINES,
  purchaseTotals,
  type DiscountType,
  type PurchaseStatus,
} from "@/lib/purchases";
import { parseExpiryInput } from "@/lib/stock";
import type { PurchaseProduct, SupplierOption } from "@/server/domain/purchases";

export type PurchaseFormLine = {
  product: PurchaseProduct;
  unitId: string;
  quantity: string;
  unitCost: string;
  lotNumber: string;
  /** As typed: DD-MM-YYYY or MM-YYYY. */
  expiry: string;
  noExpiry: boolean;
};
export type PurchaseFormValues = {
  branchId: string;
  supplierId: string;
  referenceNo: string;
  /** DD-MM-YYYY. */
  purchaseDate: string;
  status: PurchaseStatus;
  payTermValue: string;
  payTermUnit: "" | "days" | "months";
  discountType: DiscountType;
  discountValue: string;
  taxRateId: string;
  shippingAmount: string;
  shippingNote: string;
  /** Taka, minus allowed: as on the supplier's invoice. */
  roundOff: string;
  note: string;
  /** Taka paid to the supplier now; "" = nothing. Used only while the status is Received. */
  paymentAmount: string;
  paymentMethod: PaymentMethod;
  lines: PurchaseFormLine[];
};
type Line = PurchaseFormLine & { uid: number };
type LineField = "unitId" | "quantity" | "unitCost" | "lotNumber" | "expiryDate" | "productId";

const inputCls =
  "h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";
const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6";
const heading = "text-lg font-semibold text-navy";
const labelCls = "text-sm font-medium";

const newKey = () => crypto.randomUUID().replaceAll("-", "");
const plain = (poisha: number) => formatTaka(poisha, { symbol: false }).replaceAll(",", "");

/** What one of `unitId` usually costs: the default purchase price × the pack size. */
function defaultCost(p: PurchaseProduct, unitId: string): string {
  const u = p.units.find((x) => x.id === unitId);
  return p.purchasePrice === null || !u ? "" : plain(p.purchasePrice * u.quantity);
}

/**
 * D01 §5.1 add / edit purchase. No reference shows this form; the layout is Pharmiqo's own,
 * built from the manual's field list. Figures shown here are a preview: the server works
 * out every total again when the purchase is saved.
 */
export function PurchaseForm(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  branches: { id: string; name: string }[];
  suppliers: SupplierOption[];
  /** The taxes in use (Settings). */
  taxRates: { id: string; name: string; rateBp: number }[];
  /** The user may record supplier payments (purchases.pay). */
  canPay: boolean;
  initial: PurchaseFormValues;
}) {
  const router = useRouter();
  const uid = useId();
  const { lines: initialLines, ...initialHeader } = props.initial;
  const [v, setV] = useState(initialHeader);
  const [lines, setLines] = useState<Line[]>(() => initialLines.map((l, i) => ({ ...l, uid: i })));
  const nextUid = useRef(props.initial.lines.length);
  // Error keys are API paths: "supplierId", "lines.0.quantity", "discount.value", … or "form".
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One key per form: a double click or a retry after a lost answer saves only once.
  const [key] = useState(newKey);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<PurchaseProduct[] | null>(null);
  const [status, setStatus] = useState("");
  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const clear = (...paths: string[]) =>
    setErrors((prev) => {
      const next = { ...prev };
      for (const p of paths) delete next[p];
      if (Object.keys(next).every((k) => k === "form")) delete next.form;
      return next;
    });
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K], ...paths: string[]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    clear(...(paths.length ? paths : [k]));
  };
  const patch = (i: number, change: Partial<Line>, field: LineField) => {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...change } : l)));
    clear(`lines.${i}.${field}`);
  };

  function add(p: PurchaseProduct) {
    if (lines.length >= MAX_PURCHASE_LINES) {
      setStatus(t("purchases.lines.max"));
      return;
    }
    const unitId = p.units[0]!.id;
    setLines((prev) => [
      ...prev,
      {
        uid: nextUid.current++,
        product: p,
        unitId,
        quantity: "",
        unitCost: defaultCost(p, unitId),
        lotNumber: "",
        expiry: "",
        noExpiry: false,
      },
    ]);
    clear("lines");
    seq.current++; // drop any search still in flight
    setTerm("");
    setResults(null);
    setStatus(t("purchases.search.added", { name: productLabel(p) }));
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
      const res = await fetch(`/api/v1/purchases/products?q=${encodeURIComponent(q)}&limit=10`);
      if (mine !== seq.current) return;
      if (!res.ok) throw new Error(String(res.status));
      const { items } = (await res.json()) as { items: PurchaseProduct[] };
      if (mine !== seq.current) return;
      // A scanner types the code and presses Enter: an exact code adds the product at once.
      if (pickExact && items[0]?.exact) return add(items[0]);
      setResults(items);
      setStatus(
        items.length
          ? t("purchases.search.found", { n: String(items.length) })
          : t("purchases.search.none"),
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

  // Preview of the figures; null while something typed cannot be read as a number yet.
  const preview = (() => {
    try {
      if (!lines.length) return null;
      const parsed = lines.map((l) => {
        if (!/^\d{1,7}$/.test(l.quantity.trim()) || Number(l.quantity) < 1) throw new RangeError();
        const unitCost = parseTaka(l.unitCost);
        if (unitCost < 0) throw new RangeError();
        return {
          enteredQuantity: Number(l.quantity),
          packQuantity: l.product.units.find((u) => u.id === l.unitId)?.quantity ?? 1,
          unitCost,
        };
      });
      const value =
        v.discountType === "none"
          ? 0
          : v.discountType === "percent"
            ? parsePercentBp(v.discountValue || "0")
            : parseTaka(v.discountValue || "0");
      return purchaseTotals(
        parsed,
        { type: v.discountType, value },
        {
          taxRateBp: props.taxRates.find((x) => x.id === v.taxRateId)?.rateBp ?? 0,
          shippingAmount: parseTaka(v.shippingAmount || "0"),
          roundOff: parseTaka(v.roundOff || "0"),
        },
      );
    } catch {
      return null;
    }
  })();
  const lineTotal = (l: Line): string => {
    try {
      if (!/^\d{1,7}$/.test(l.quantity.trim())) return "—";
      const cost = parseTaka(l.unitCost);
      return cost < 0 ? "—" : formatTaka(Number(l.quantity) * cost);
    } catch {
      return "—";
    }
  };

  // Money can change hands only for goods that are received.
  const payNow = props.canPay && v.status === "received";
  const dueAfter = (() => {
    if (!preview) return null;
    if (!payNow || !v.paymentAmount.trim()) return preview.total;
    try {
      const paid = parseTaka(v.paymentAmount);
      return paid < 0 || paid > preview.total ? null : preview.total - paid;
    } catch {
      return null;
    }
  })();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    let purchaseDate = "";
    try {
      purchaseDate = parseDisplayDate(v.purchaseDate);
    } catch {
      local.purchaseDate = t("purchases.err.date");
    }
    if (!lines.length) local.lines = t("purchases.err.noLines");
    const body = {
      branchId: v.branchId,
      supplierId: v.supplierId,
      referenceNo: v.referenceNo,
      purchaseDate,
      status: v.status,
      payTermValue: v.payTermValue,
      payTermUnit: v.payTermUnit,
      discount: { type: v.discountType, value: v.discountValue },
      taxRateId: v.taxRateId,
      shippingAmount: v.shippingAmount,
      shippingNote: v.shippingNote,
      roundOff: v.roundOff,
      note: v.note,
      ...(payNow ? { payment: { amount: v.paymentAmount, method: v.paymentMethod } } : {}),
      lines: lines.map((l, i) => {
        let expiryDate: string | null = null;
        if (!l.noExpiry && l.expiry.trim()) {
          try {
            expiryDate = parseExpiryInput(l.expiry);
          } catch (err) {
            local[`lines.${i}.expiryDate`] = (err as Error).message;
          }
        } else if (!l.noExpiry && v.status === "received") {
          local[`lines.${i}.expiryDate`] = t("stock.err.expiryRequired");
        }
        return {
          productId: l.product.id,
          unitId: l.unitId,
          quantity: l.quantity,
          unitCost: l.unitCost,
          lotNumber: l.lotNumber,
          expiryDate,
          noExpiry: l.noExpiry,
        };
      }),
      ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
    };
    const show = (next: Record<string, string>) => {
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) {
        const id = first === "lines" ? `${uid}-q` : `${uid}-${first}`;
        document.getElementById(id)?.focus();
      }
    };
    if (Object.keys(local).length) return show({ ...local, form: t("contacts.formErrors") });
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(
        props.mode === "edit" ? `/api/v1/purchases/${props.id}` : "/api/v1/purchases",
        {
          method: props.mode === "edit" ? "PATCH" : "POST",
          headers: { "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const saved = (await res.json()) as { id: string; status: PurchaseStatus };
        const note =
          saved.status === "received"
            ? props.mode === "edit"
              ? "received"
              : "createdReceived"
            : props.mode === "edit"
              ? "updated"
              : "created";
        router.push(`/purchases/${saved.id}?saved=${note}`);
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
      for (const d of list) if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
      next.form =
        res.status === 422 && list.length
          ? t("contacts.formErrors")
          : (payload?.error?.message ?? t("users.genericError"));
      show(next);
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  const fieldProps = (path: string) => ({
    id: `${uid}-${path}`,
    "aria-invalid": errors[path] ? (true as const) : undefined,
    "aria-describedby": errors[path] ? `${uid}-${path}-err` : undefined,
  });
  const errorOf = (path: string) =>
    errors[path] && (
      <p id={`${uid}-${path}-err`} className="mt-1 text-xs text-danger">
        {errors[path]}
      </p>
    );
  const cancelHref = props.mode === "edit" ? `/purchases/${props.id}` : "/purchases";

  return (
    <div className="flex flex-col gap-4">
      {errors.form && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
        </p>
      )}
      <form id={`${uid}-form`} onSubmit={save} noValidate>
        <section className={`${card} border-t-4 border-t-brand-blue`}>
          <h2 className={heading}>{t("purchases.section.details")}</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className={labelCls} htmlFor={`${uid}-supplierId`}>
                {t("purchases.field.supplier")}
              </label>
              <select
                {...fieldProps("supplierId")}
                required
                value={v.supplierId}
                onChange={(e) => {
                  const s = props.suppliers.find((x) => x.id === e.target.value);
                  setV((prev) => ({
                    ...prev,
                    supplierId: e.target.value,
                    // The supplier's usual pay term is offered; it can be changed.
                    payTermValue: s?.payTermValue ? String(s.payTermValue) : "",
                    payTermUnit: s?.payTermUnit ?? "",
                  }));
                  clear("supplierId", "payTermValue", "payTermUnit");
                }}
                className={`${inputCls} mt-1`}
              >
                <option value="">{t("purchases.field.chooseSupplier")}</option>
                {props.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.isActive ? s.name : t("purchases.field.inactive", { name: s.name })}
                  </option>
                ))}
              </select>
              {errorOf("supplierId")}
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-referenceNo`}>
                {t("purchases.field.reference")}
              </label>
              <input
                {...fieldProps("referenceNo")}
                autoComplete="off"
                maxLength={30}
                value={v.referenceNo}
                onChange={(e) => set("referenceNo", e.target.value)}
                aria-describedby={`${uid}-referenceNo-hint${errors.referenceNo ? ` ${uid}-referenceNo-err` : ""}`}
                className={`${inputCls} mt-1`}
              />
              {errorOf("referenceNo")}
              <p id={`${uid}-referenceNo-hint`} className="mt-1 text-xs text-muted">
                {t("purchases.field.referenceHint")}
              </p>
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-purchaseDate`}>
                {t("purchases.field.date")}
              </label>
              <input
                {...fieldProps("purchaseDate")}
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                placeholder="DD-MM-YYYY"
                required
                value={v.purchaseDate}
                onChange={(e) => set("purchaseDate", e.target.value)}
                className={`${inputCls} mt-1 tabular-nums`}
              />
              {errorOf("purchaseDate")}
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-branchId`}>
                {t("stock.field.location")}
              </label>
              <select
                {...fieldProps("branchId")}
                value={v.branchId}
                onChange={(e) => set("branchId", e.target.value)}
                className={`${inputCls} mt-1`}
              >
                {props.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {errorOf("branchId")}
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-status`}>
                {t("purchases.field.status")}
              </label>
              <select
                {...fieldProps("status")}
                value={v.status}
                onChange={(e) => {
                  set("status", e.target.value as PurchaseStatus);
                  // "Expiry required" depends on the status: drop those messages.
                  clear(...lines.map((_, i) => `lines.${i}.expiryDate`));
                }}
                aria-describedby={`${uid}-status-hint`}
                className={`${inputCls} mt-1`}
              >
                <option value="received">{t("purchases.status.received")}</option>
                <option value="ordered">{t("purchases.status.ordered")}</option>
              </select>
              {errorOf("status")}
              <p id={`${uid}-status-hint`} className="mt-1 text-xs text-muted">
                {t("purchases.field.statusHint")}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={labelCls} htmlFor={`${uid}-payTermValue`}>
                  {t("purchases.field.payTerm")}
                </label>
                <input
                  {...fieldProps("payTermValue")}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  value={v.payTermValue}
                  onChange={(e) =>
                    set("payTermValue", e.target.value, "payTermValue", "payTermUnit")
                  }
                  className={`${inputCls} mt-1 tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor={`${uid}-payTermUnit`}>
                  {t("purchases.field.payTermUnit")}
                </label>
                <select
                  {...fieldProps("payTermUnit")}
                  value={v.payTermUnit}
                  onChange={(e) =>
                    set(
                      "payTermUnit",
                      e.target.value as "" | "days" | "months",
                      "payTermValue",
                      "payTermUnit",
                    )
                  }
                  className={`${inputCls} mt-1`}
                >
                  <option value="">{t("purchases.field.noPayTerm")}</option>
                  <option value="days">{t("contacts.unit.days")}</option>
                  <option value="months">{t("contacts.unit.months")}</option>
                </select>
              </div>
              <div className="col-span-2">
                {errorOf("payTermValue")}
                {errorOf("payTermUnit")}
              </div>
            </div>
          </div>
        </section>
      </form>

      <section className={card}>
        <h2 className={heading}>{t("purchases.section.products")}</h2>
        {/* Its own form, so that Enter (or a scanner) searches instead of saving the purchase. */}
        <form
          role="search"
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search(term, true);
          }}
        >
          <label className="sr-only" htmlFor={`${uid}-q`}>
            {t("purchases.search.label")}
          </label>
          <input
            id={`${uid}-q`}
            ref={searchRef}
            type="search"
            autoComplete="off"
            maxLength={100}
            value={term}
            aria-invalid={errors.lines ? true : undefined}
            aria-describedby={errors.lines ? `${uid}-lines-err` : undefined}
            onChange={(e) => {
              setTerm(e.target.value);
              if (!e.target.value.trim()) {
                seq.current++;
                setResults(null);
                setStatus("");
              }
            }}
            placeholder={t("purchases.search.placeholder")}
            className={`${inputCls} flex-1`}
          />
          <button
            type="submit"
            className="flex h-10 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-semibold text-white"
          >
            <Search aria-hidden className="size-4" />
            {t("common.search")}
          </button>
        </form>
        {errorOf("lines")}
        <p role="status" className="mt-2 min-h-5 text-sm text-muted">
          {status}
        </p>
        {results && results.length > 0 && (
          <ul
            aria-label={t("purchases.search.results")}
            className="mt-1 divide-y divide-line/70 rounded-md border border-line"
          >
            {results.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => add(p)}
                  aria-label={t("purchases.search.add", { name: productLabel(p) })}
                  className="flex w-full flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-left text-sm hover:bg-blue-50"
                >
                  <span>
                    <span className="font-medium">{productLabel(p)}</span>
                    {p.genericName && <span className="text-muted"> · {p.genericName}</span>}
                  </span>
                  <span className="text-xs text-muted tabular-nums">
                    {p.sku} · {p.units.map((u) => u.shortName).join(", ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">{t("purchases.lines.hint")}</p>

        {lines.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
            {t("purchases.lines.empty")}
          </p>
        ) : (
          <ol className="mt-3 flex flex-col gap-4">
            {lines.map((l, i) => {
              const n = String(i + 1);
              const p = (f: LineField) => `lines.${i}.${f}`;
              const name = productLabel(l.product);
              const unit = l.product.units.find((u) => u.id === l.unitId) ?? l.product.units[0]!;
              const stockUnit = l.product.units[0]!;
              const entered = /^\d{1,7}$/.test(l.quantity.trim()) ? Number(l.quantity) : null;
              return (
                <li key={l.uid} className="rounded-lg border border-line p-3 sm:p-4">
                  <fieldset form={`${uid}-form`}>
                    <legend className="float-left max-w-[calc(100%-3rem)] text-sm font-semibold break-words text-navy">
                      {t("purchases.lines.heading", { n, name })}
                    </legend>
                    <button
                      type="button"
                      aria-label={t("purchases.lines.remove", { n })}
                      onClick={() => {
                        setLines((prev) => prev.filter((_, k) => k !== i));
                        setErrors({});
                      }}
                      className="float-right grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-red-50"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                    <p className="clear-both text-xs text-muted tabular-nums">{l.product.sku}</p>
                    {errors[p("productId")] && (
                      <p className="mt-1 text-xs text-danger">{errors[p("productId")]}</p>
                    )}
                    <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-5">
                      <div>
                        <label className={labelCls} htmlFor={`${uid}-${p("unitId")}`}>
                          {t("purchases.field.unit")}
                        </label>
                        <select
                          {...fieldProps(p("unitId"))}
                          form={`${uid}-form`}
                          value={l.unitId}
                          onChange={(e) => {
                            // Keep a cost the user typed; replace one that was only offered.
                            const offered = l.unitCost === defaultCost(l.product, l.unitId);
                            patch(
                              i,
                              {
                                unitId: e.target.value,
                                unitCost: offered
                                  ? defaultCost(l.product, e.target.value)
                                  : l.unitCost,
                              },
                              "unitId",
                            );
                          }}
                          className={`${inputCls} mt-1`}
                        >
                          {l.product.units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.quantity === 1
                                ? u.name
                                : t("purchases.unitOption", {
                                    name: u.name,
                                    quantity: String(u.quantity),
                                    unit: stockUnit.shortName,
                                  })}
                            </option>
                          ))}
                        </select>
                        {errorOf(p("unitId"))}
                      </div>
                      <div>
                        <label className={labelCls} htmlFor={`${uid}-${p("quantity")}`}>
                          {t("purchases.field.quantity")}
                        </label>
                        <input
                          {...fieldProps(p("quantity"))}
                          form={`${uid}-form`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={7}
                          required
                          value={l.quantity}
                          onChange={(e) => patch(i, { quantity: e.target.value }, "quantity")}
                          className={`${inputCls} mt-1 tabular-nums`}
                        />
                        {errorOf(p("quantity"))}
                        {unit.quantity > 1 && entered !== null && entered > 0 && (
                          <p className="mt-1 text-xs text-muted tabular-nums">
                            {t("purchases.lines.stockUnits", {
                              quantity: String(entered * unit.quantity),
                              unit: stockUnit.shortName,
                            })}
                          </p>
                        )}
                      </div>
                      <div>
                        <label className={labelCls} htmlFor={`${uid}-${p("unitCost")}`}>
                          {t("purchases.field.unitCost", { unit: unit.shortName })}
                        </label>
                        <input
                          {...fieldProps(p("unitCost"))}
                          form={`${uid}-form`}
                          inputMode="decimal"
                          autoComplete="off"
                          maxLength={13}
                          required
                          value={l.unitCost}
                          onChange={(e) => patch(i, { unitCost: e.target.value }, "unitCost")}
                          className={`${inputCls} mt-1 tabular-nums`}
                        />
                        {errorOf(p("unitCost"))}
                        <p className="mt-1 text-xs text-muted">{t("purchases.lines.free")}</p>
                      </div>
                      <div>
                        <label className={labelCls} htmlFor={`${uid}-${p("lotNumber")}`}>
                          {t("stock.field.lot")}
                        </label>
                        <input
                          {...fieldProps(p("lotNumber"))}
                          form={`${uid}-form`}
                          autoComplete="off"
                          maxLength={40}
                          value={l.lotNumber}
                          onChange={(e) => patch(i, { lotNumber: e.target.value }, "lotNumber")}
                          className={`${inputCls} mt-1`}
                        />
                        {errorOf(p("lotNumber"))}
                      </div>
                      <div>
                        <label className={labelCls} htmlFor={`${uid}-${p("expiryDate")}`}>
                          {t("purchases.field.expiryOptional")}
                        </label>
                        <input
                          {...fieldProps(p("expiryDate"))}
                          form={`${uid}-form`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={10}
                          placeholder="DD-MM-YYYY"
                          disabled={l.noExpiry}
                          value={l.noExpiry ? "" : l.expiry}
                          onChange={(e) => patch(i, { expiry: e.target.value }, "expiryDate")}
                          className={`${inputCls} mt-1 tabular-nums`}
                        />
                        {errorOf(p("expiryDate"))}
                        <label className="mt-2 flex min-h-6 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={l.noExpiry}
                            onChange={(e) => patch(i, { noExpiry: e.target.checked }, "expiryDate")}
                          />
                          {t("stock.field.noExpiry")}
                        </label>
                      </div>
                    </div>
                    <p className="mt-3 text-right text-sm">
                      <span className="text-muted">{t("purchases.lines.lineTotal")}: </span>
                      <span data-line-total className="font-semibold tabular-nums">
                        {lineTotal(l)}
                      </span>
                    </p>
                  </fieldset>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className={card}>
        <h2 className={heading}>{t("purchases.section.summary")}</h2>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <div className="grid content-start gap-4 sm:grid-cols-2">
            <div>
              <label className={labelCls} htmlFor={`${uid}-discount.type`}>
                {t("purchases.field.discountType")}
              </label>
              <select
                {...fieldProps("discount.type")}
                form={`${uid}-form`}
                value={v.discountType}
                onChange={(e) => {
                  setV((prev) => ({
                    ...prev,
                    discountType: e.target.value as DiscountType,
                    discountValue: "",
                  }));
                  clear("discount.type", "discount.value");
                }}
                className={`${inputCls} mt-1`}
              >
                <option value="none">{t("purchases.discount.none")}</option>
                <option value="fixed">{t("purchases.discount.fixed")}</option>
                <option value="percent">{t("purchases.discount.percent")}</option>
              </select>
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-discount.value`}>
                {t("purchases.field.discountValue")}
              </label>
              <input
                {...fieldProps("discount.value")}
                form={`${uid}-form`}
                inputMode="decimal"
                autoComplete="off"
                maxLength={14}
                disabled={v.discountType === "none"}
                value={v.discountType === "none" ? "" : v.discountValue}
                onChange={(e) => set("discountValue", e.target.value, "discount.value")}
                className={`${inputCls} mt-1 tabular-nums`}
              />
              {errorOf("discount.value")}
            </div>
            {props.taxRates.length > 0 && (
              <div>
                <label className={labelCls} htmlFor={`${uid}-taxRateId`}>
                  {t("charges.tax")}
                </label>
                <select
                  {...fieldProps("taxRateId")}
                  form={`${uid}-form`}
                  value={v.taxRateId}
                  onChange={(e) => set("taxRateId", e.target.value)}
                  className={`${inputCls} mt-1`}
                >
                  <option value="">{t("charges.noTax")}</option>
                  {props.taxRates.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} ({formatPercentBp(x.rateBp)}%)
                    </option>
                  ))}
                </select>
                {errorOf("taxRateId")}
              </div>
            )}
            <div>
              <label className={labelCls} htmlFor={`${uid}-shippingAmount`}>
                {t("charges.shipping")}
              </label>
              <input
                {...fieldProps("shippingAmount")}
                form={`${uid}-form`}
                inputMode="decimal"
                autoComplete="off"
                maxLength={12}
                value={v.shippingAmount}
                onChange={(e) => set("shippingAmount", e.target.value)}
                className={`${inputCls} mt-1 tabular-nums`}
              />
              {errorOf("shippingAmount")}
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-shippingNote`}>
                {t("charges.shippingNote")}
              </label>
              <input
                {...fieldProps("shippingNote")}
                form={`${uid}-form`}
                autoComplete="off"
                maxLength={200}
                value={v.shippingNote}
                onChange={(e) => set("shippingNote", e.target.value)}
                className={`${inputCls} mt-1`}
              />
              {errorOf("shippingNote")}
            </div>
            <div>
              <label className={labelCls} htmlFor={`${uid}-roundOff`}>
                {t("charges.roundOff")}
              </label>
              <input
                {...fieldProps("roundOff")}
                form={`${uid}-form`}
                autoComplete="off"
                maxLength={8}
                value={v.roundOff}
                onChange={(e) => set("roundOff", e.target.value)}
                aria-describedby={`${uid}-roundOff-hint${errors.roundOff ? ` ${uid}-roundOff-err` : ""}`}
                className={`${inputCls} mt-1 tabular-nums`}
              />
              {errorOf("roundOff")}
              <p id={`${uid}-roundOff-hint`} className="mt-1 text-xs text-muted">
                {t("charges.roundOffHint")}
              </p>
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls} htmlFor={`${uid}-note`}>
                {t("purchases.field.note")}
              </label>
              <textarea
                {...fieldProps("note")}
                form={`${uid}-form`}
                rows={3}
                maxLength={500}
                value={v.note}
                onChange={(e) => set("note", e.target.value)}
                className={`${inputCls} mt-1 h-auto py-2`}
              />
              {errorOf("note")}
            </div>
            {payNow && (
              <>
                <div>
                  <label className={labelCls} htmlFor={`${uid}-payment.amount`}>
                    {t("payments.field.paidNow")}
                  </label>
                  <input
                    {...fieldProps("payment.amount")}
                    form={`${uid}-form`}
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={14}
                    value={v.paymentAmount}
                    onChange={(e) => set("paymentAmount", e.target.value, "payment.amount")}
                    aria-describedby={`${uid}-payment-hint${errors["payment.amount"] ? ` ${uid}-payment.amount-err` : ""}`}
                    className={`${inputCls} mt-1 tabular-nums`}
                  />
                  {errorOf("payment.amount")}
                  <p id={`${uid}-payment-hint`} className="mt-1 text-xs text-muted">
                    {t("payments.field.paidNowHint")}
                  </p>
                </div>
                <div>
                  <label className={labelCls} htmlFor={`${uid}-payment.method`}>
                    {t("payments.field.method")}
                  </label>
                  <select
                    {...fieldProps("payment.method")}
                    form={`${uid}-form`}
                    value={v.paymentMethod}
                    onChange={(e) =>
                      set("paymentMethod", e.target.value as PaymentMethod, "payment.method")
                    }
                    className={`${inputCls} mt-1`}
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`payments.method.${m}`)}
                      </option>
                    ))}
                  </select>
                  {errorOf("payment.method")}
                </div>
              </>
            )}
          </div>
          <dl
            aria-live="polite"
            className="grid h-fit grid-cols-[1fr_auto] gap-x-6 gap-y-2 rounded-lg bg-slate-50 p-4 text-sm tabular-nums"
          >
            <dt className="text-muted">{t("purchases.subtotal")}</dt>
            <dd data-total="subtotal" className="text-right">
              {preview ? formatTaka(preview.subtotal) : "—"}
            </dd>
            <dt className="text-muted">{t("purchases.discount")}</dt>
            <dd data-total="discount" className="text-right">
              {preview ? formatTaka(preview.discountAmount) : "—"}
            </dd>
            {preview &&
              chargeRows({
                taxName: props.taxRates.find((x) => x.id === v.taxRateId)?.name ?? null,
                taxRateBp: props.taxRates.find((x) => x.id === v.taxRateId)?.rateBp ?? 0,
                ...preview,
              }).map(([key, name, value]) => (
                <div key={key} className="contents">
                  <dt className="text-muted">{name}</dt>
                  <dd data-total={key} className="text-right">
                    {value}
                  </dd>
                </div>
              ))}
            <dt className="border-t border-line pt-2 text-base font-semibold text-navy">
              {t("purchases.total")}
            </dt>
            <dd
              data-total="total"
              className="border-t border-line pt-2 text-right text-base font-semibold text-navy"
            >
              {preview ? formatTaka(preview.total) : "—"}
            </dd>
            {payNow && (
              <>
                <dt className="text-muted">{t("payments.dueAfter")}</dt>
                <dd data-total="due" className="text-right">
                  {dueAfter === null ? "—" : formatTaka(dueAfter)}
                </dd>
              </>
            )}
          </dl>
        </div>
      </section>

      <div className="flex flex-wrap justify-end gap-3">
        <Link
          href={cancelHref}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm leading-10"
        >
          {t("common.cancel")}
        </Link>
        <button
          type="submit"
          form={`${uid}-form`}
          disabled={busy}
          className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {busy ? t("common.saving") : t("purchases.save")}
        </button>
      </div>
    </div>
  );
}
