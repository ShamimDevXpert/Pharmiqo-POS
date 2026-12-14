"use client";

import { Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formatDisplayDate, parseDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { returnAmount } from "@/lib/purchase-returns";

const inputCls =
  "h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const newKey = () => crypto.randomUUID().replaceAll("-", "");

export type ReturnFormLine = {
  purchaseLineId: string;
  lineNo: number;
  productName: string;
  sku: string;
  unitShortName: string;
  lotNumber: string | null;
  expiryDate: string | null;
  quantity: number;
  returned: number;
  inStock: number;
  returnable: number;
  net: number;
};

type ApiError = {
  error?: { message?: string; details?: { path?: string; message?: string }[] };
} | null;

/** A quantity as typed: a whole number from 1 up to what can still go back, else null. */
function typed(raw: string, max: number): number | null {
  const v = raw.trim();
  if (!/^\d{1,7}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= max ? n : null;
}

/**
 * D01 §5.6: send goods of one received purchase back to the supplier. The amounts shown are
 * worked out with the same rule the server uses (D48); the server decides.
 */
export function ReturnForm(props: {
  purchaseId: string;
  purchaseReference: string;
  /** Today, DD-MM-YYYY (business time zone). */
  today: string;
  lines: ReturnFormLine[];
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [returnDate, setReturnDate] = useState(props.today);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);

  const rows = props.lines.map((l) => {
    const raw = (qty[l.purchaseLineId] ?? "").trim();
    const n = raw === "" ? 0 : typed(raw, l.returnable);
    return {
      ...l,
      raw,
      n,
      amount: n ? returnAmount(l.net, l.quantity, l.returned, n) : 0,
    };
  });
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const chosen = rows.filter((r) => r.raw !== "");

  const clear = (path: string) =>
    setErrors((prev) => {
      const next = { ...prev };
      delete next[path];
      if (Object.keys(next).every((x) => x === "form")) delete next.form;
      return next;
    });

  function check(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string> = {};
    try {
      parseDisplayDate(returnDate);
    } catch {
      next.returnDate = t("returns.err.date");
    }
    for (const r of rows) {
      if (r.raw !== "" && r.n === null) {
        next[`q-${r.purchaseLineId}`] = t("returns.err.quantity", {
          max: String(r.returnable),
          unit: r.unitShortName,
        });
      }
    }
    if (chosen.length === 0) next.lines = t("returns.err.none");
    if (Object.keys(next).length) {
      setErrors({ ...next, form: t("contacts.formErrors") });
      const first = Object.keys(next)[0]!;
      const target =
        first === "lines"
          ? `q-${props.lines.find((l) => l.returnable > 0)?.purchaseLineId}`
          : first === "returnDate"
            ? "rf-returnDate"
            : first;
      document.getElementById(target)?.focus();
      return;
    }
    setErrors({});
    dialog.current?.showModal();
  }

  async function post() {
    setBusy(true);
    try {
      const res = await fetch("/api/v1/purchase-returns", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({
          purchaseId: props.purchaseId,
          returnDate: parseDisplayDate(returnDate),
          note,
          lines: chosen.map((r) => ({ purchaseLineId: r.purchaseLineId, quantity: r.raw })),
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { id: string };
        router.push(`/purchase-returns/${body.id}?saved=created`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as ApiError;
      const list = Array.isArray(payload?.error?.details) ? payload.error.details : [];
      const next: Record<string, string> = {};
      for (const d of list) {
        if (!d.path) continue;
        const m = /^lines\.(\d+)\./.exec(d.path);
        const line = m ? chosen[Number(m[1])] : undefined;
        const path = line ? `q-${line.purchaseLineId}` : d.path;
        if (!next[path]) next[path] = d.message ?? "";
      }
      next.form =
        res.status === 422 && list.length
          ? t("contacts.formErrors")
          : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      // What the server refused may be stale stock: a new attempt is a new request.
      setKey(newKey());
      dialog.current?.close();
    } catch {
      setErrors({ form: t("users.genericError") });
      dialog.current?.close();
    } finally {
      setBusy(false);
    }
  }

  const th = "px-2 py-2.5 font-semibold sm:px-3";
  const td = "px-2 py-2.5 align-top sm:px-3";
  return (
    <form onSubmit={check} noValidate className="flex flex-col gap-4">
      {errors.form && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
          {errors.purchaseId && <span className="block">{errors.purchaseId}</span>}
        </p>
      )}
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium" htmlFor="rf-returnDate">
              {t("returns.field.date")}
            </label>
            <input
              id="rf-returnDate"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              placeholder="DD-MM-YYYY"
              value={returnDate}
              onChange={(e) => {
                setReturnDate(e.target.value);
                clear("returnDate");
              }}
              aria-invalid={errors.returnDate ? true : undefined}
              aria-describedby={errors.returnDate ? "rf-returnDate-err" : undefined}
              className={`mt-1 tabular-nums ${inputCls}`}
            />
            {errors.returnDate && (
              <p id="rf-returnDate-err" className="mt-1 text-xs text-danger">
                {errors.returnDate}
              </p>
            )}
          </div>
          <div>
            <label className="text-sm font-medium" htmlFor="rf-note">
              {t("returns.field.note")}
            </label>
            <input
              id="rf-note"
              autoComplete="off"
              maxLength={500}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                clear("note");
              }}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby={errors.note ? "rf-note-err" : undefined}
              className={`mt-1 ${inputCls}`}
            />
            {errors.note && (
              <p id="rf-note-err" className="mt-1 text-xs text-danger">
                {errors.note}
              </p>
            )}
          </div>
        </div>
      </section>
      <section
        aria-labelledby="rf-lines"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6"
      >
        <h2 id="rf-lines" className="text-lg font-semibold text-navy">
          {t("returns.lines")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("returns.linesHint")}</p>
        {errors.lines && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {errors.lines}
          </p>
        )}
        <table id="return-lines-table" className="mt-3 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th scope="col" className={th}>
                {t("purchases.view.col.product")}
              </th>
              <th scope="col" className={`${th} hidden text-right md:table-cell`}>
                {t("returns.col.received")}
              </th>
              <th scope="col" className={`${th} hidden text-right md:table-cell`}>
                {t("returns.col.returned")}
              </th>
              <th scope="col" className={`${th} hidden text-right sm:table-cell`}>
                {t("returns.col.canReturn")}
              </th>
              <th scope="col" className={`${th} w-24 sm:w-32`}>
                {t("returns.col.quantity")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("returns.col.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const id = `q-${r.purchaseLineId}`;
              const err = errors[id];
              return (
                <tr key={r.purchaseLineId} className="border-b border-line/70">
                  <td data-col="product" className={td}>
                    <span className="font-medium">{r.productName}</span>
                    <span className="block text-xs text-muted">
                      {r.lotNumber ?? t("stock.noLot")} ·{" "}
                      {r.expiryDate ? formatDisplayDate(r.expiryDate) : t("stock.noExpiry")}
                    </span>
                    <span className="block text-xs text-muted tabular-nums sm:hidden">
                      {t("returns.canReturnShort", {
                        quantity: String(r.returnable),
                        unit: r.unitShortName,
                      })}
                    </span>
                  </td>
                  <td className={`${td} hidden text-right tabular-nums md:table-cell`}>
                    {r.quantity} {r.unitShortName}
                  </td>
                  <td className={`${td} hidden text-right tabular-nums md:table-cell`}>
                    {r.returned}
                  </td>
                  <td
                    data-col="returnable"
                    className={`${td} hidden text-right tabular-nums sm:table-cell`}
                  >
                    {r.returnable}
                    {r.inStock < r.quantity - r.returned && (
                      <span className="block text-xs text-muted">
                        {t("returns.inStock", { quantity: String(r.inStock) })}
                      </span>
                    )}
                  </td>
                  <td className={td}>
                    <label className="sr-only" htmlFor={id}>
                      {t("returns.quantityOf", { product: r.productName })}
                    </label>
                    <input
                      id={id}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={7}
                      disabled={r.returnable === 0}
                      value={qty[r.purchaseLineId] ?? ""}
                      onChange={(e) => {
                        setQty((prev) => ({ ...prev, [r.purchaseLineId]: e.target.value }));
                        clear(id);
                        clear("lines");
                      }}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={err ? `${id}-err` : undefined}
                      className={`tabular-nums disabled:bg-slate-100 ${inputCls}`}
                    />
                    {err && (
                      <p id={`${id}-err`} className="mt-1 text-xs text-danger">
                        {err}
                      </p>
                    )}
                  </td>
                  <td data-col="amount" className={`${td} text-right tabular-nums`}>
                    {r.amount ? formatTaka(r.amount) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-4 flex justify-end gap-6 text-base font-semibold text-navy">
          <span>{t("returns.total")}</span>
          <span data-total="return" className="tabular-nums">
            {formatTaka(total)}
          </span>
        </p>
      </section>
      <div className="flex flex-wrap justify-end gap-2">
        <Link
          href={`/purchases/${props.purchaseId}`}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm leading-10"
        >
          {t("common.cancel")}
        </Link>
        <button
          type="submit"
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
        >
          <Undo2 aria-hidden className="size-4" />
          {t("returns.post")}
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="rf-confirm"
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5">
          <h2 id="rf-confirm" className="text-base font-semibold text-navy">
            {t("returns.confirmTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {t("returns.confirm", {
              units: String(chosen.reduce((sum, r) => sum + (r.n ?? 0), 0)),
              amount: formatTaka(total),
              reference: props.purchaseReference,
            })}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-9 rounded-md border border-line px-4 text-sm"
            >
              {t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={post}
              className="h-9 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? t("common.saving") : t("returns.confirmYes")}
            </button>
          </div>
        </div>
      </dialog>
    </form>
  );
}
