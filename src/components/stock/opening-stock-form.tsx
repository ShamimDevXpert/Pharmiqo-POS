"use client";

import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { t } from "@/lib/i18n";
import { MAX_OPENING_LINES, parseExpiryInput } from "@/lib/stock";

type Line = {
  uid: number;
  quantity: string;
  unitCost: string;
  lotNumber: string;
  expiry: string;
  noExpiry: boolean;
};
type LineField = "quantity" | "unitCost" | "lotNumber" | "expiryDate";

const inputCls =
  "h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";

const newKey = () => crypto.randomUUID().replaceAll("-", "");

/** D01 §4.6 opening stock: one or more lines, each with its own lot, expiry and cost (D36). */
export function OpeningStockForm(props: {
  productId: string;
  unitShortName: string;
  /** Taka string of the product's default purchase price, or "" when unknown or hidden. */
  defaultCost: string;
  branches: { id: string; name: string }[];
  defaultBranchId: string;
}) {
  const router = useRouter();
  const uid = useId();
  const blank = (n: number): Line => ({
    uid: n,
    quantity: "",
    unitCost: props.defaultCost,
    lotNumber: "",
    expiry: "",
    noExpiry: false,
  });
  const [branchId, setBranchId] = useState(props.defaultBranchId);
  const [lines, setLines] = useState<Line[]>([blank(0)]);
  const [nextUid, setNextUid] = useState(1);
  // Error keys are API paths: "branchId", "lines.0.quantity", … or "form".
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One key per form: a double click or a retry after a lost answer posts only once.
  const [key] = useState(newKey);

  const patch = (i: number, change: Partial<Line>, field?: LineField) => {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...change } : l)));
    if (field) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[`lines.${i}.${field}`];
        if (Object.keys(next).every((k) => k === "form")) delete next.form;
        return next;
      });
    }
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    const body = {
      branchId,
      lines: lines.map((l, i) => {
        let expiryDate: string | null = null;
        if (!l.noExpiry) {
          try {
            if (!l.expiry.trim()) throw new RangeError(t("stock.err.expiryRequired"));
            expiryDate = parseExpiryInput(l.expiry);
          } catch (err) {
            local[`lines.${i}.expiryDate`] = (err as Error).message;
          }
        }
        return { quantity: l.quantity, unitCost: l.unitCost, lotNumber: l.lotNumber, expiryDate };
      }),
    };
    const show = (next: Record<string, string>) => {
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) document.getElementById(`${uid}-${first}`)?.focus();
    };
    if (Object.keys(local).length) return show({ ...local, form: t("contacts.formErrors") });
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(`/api/v1/products/${props.productId}/opening-stock`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        router.push(`/products/${props.productId}?saved=opening`);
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

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4">
      {errors.form && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
        </p>
      )}
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <div className="max-w-sm">
          <label className="text-sm font-medium" htmlFor={`${uid}-branchId`}>
            {t("stock.field.location")}
          </label>
          <select
            {...fieldProps("branchId")}
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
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
        <p className="mt-4 text-xs text-muted">{t("stock.opening.hint")}</p>

        <ol className="mt-3 flex flex-col gap-4">
          {lines.map((l, i) => {
            const n = String(i + 1);
            const p = (f: LineField) => `lines.${i}.${f}`;
            return (
              <li key={l.uid} className="rounded-lg border border-line p-3 sm:p-4">
                <fieldset>
                  <legend className="float-left text-sm font-semibold text-navy">
                    {t("stock.opening.line", { n })}
                  </legend>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      aria-label={t("stock.opening.removeLine", { n })}
                      onClick={() => {
                        setLines((prev) => prev.filter((_, k) => k !== i));
                        setErrors({});
                      }}
                      className="float-right grid size-9 place-items-center rounded-md border border-line text-danger hover:bg-red-50"
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </button>
                  )}
                  <div className="clear-both grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="text-sm font-medium" htmlFor={`${uid}-${p("quantity")}`}>
                        {t("stock.field.quantity", { unit: props.unitShortName })}
                      </label>
                      <input
                        {...fieldProps(p("quantity"))}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={7}
                        required
                        value={l.quantity}
                        onChange={(e) => patch(i, { quantity: e.target.value }, "quantity")}
                        className={`${inputCls} mt-1 tabular-nums`}
                      />
                      {errorOf(p("quantity"))}
                    </div>
                    <div>
                      <label className="text-sm font-medium" htmlFor={`${uid}-${p("unitCost")}`}>
                        {t("stock.field.unitCost", { unit: props.unitShortName })}
                      </label>
                      <input
                        {...fieldProps(p("unitCost"))}
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={12}
                        required
                        value={l.unitCost}
                        onChange={(e) => patch(i, { unitCost: e.target.value }, "unitCost")}
                        className={`${inputCls} mt-1 tabular-nums`}
                      />
                      {errorOf(p("unitCost"))}
                    </div>
                    <div>
                      <label className="text-sm font-medium" htmlFor={`${uid}-${p("lotNumber")}`}>
                        {t("stock.field.lot")}
                      </label>
                      <input
                        {...fieldProps(p("lotNumber"))}
                        autoComplete="off"
                        maxLength={40}
                        value={l.lotNumber}
                        onChange={(e) => patch(i, { lotNumber: e.target.value }, "lotNumber")}
                        className={`${inputCls} mt-1`}
                      />
                      {errorOf(p("lotNumber"))}
                    </div>
                    <div>
                      <label className="text-sm font-medium" htmlFor={`${uid}-${p("expiryDate")}`}>
                        {t("stock.field.expiry")}
                      </label>
                      <input
                        {...fieldProps(p("expiryDate"))}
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
                </fieldset>
              </li>
            );
          })}
        </ol>
        {lines.length < MAX_OPENING_LINES && (
          <button
            type="button"
            onClick={() => {
              setLines((prev) => [...prev, blank(nextUid)]);
              setNextUid((n) => n + 1);
            }}
            className="mt-3 flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50"
          >
            <Plus aria-hidden className="size-4" />
            {t("stock.opening.addLine")}
          </button>
        )}
      </section>
      <div className="flex flex-wrap justify-end gap-3">
        <Link
          href={`/products/${props.productId}`}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm leading-10"
        >
          {t("common.cancel")}
        </Link>
        <button
          type="submit"
          disabled={busy}
          className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {busy ? t("common.saving") : t("stock.opening.save")}
        </button>
      </div>
    </form>
  );
}
