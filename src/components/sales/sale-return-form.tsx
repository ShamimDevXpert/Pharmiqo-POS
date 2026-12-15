"use client";

import { Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { allocate, formatTaka } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";
import { saleReturnValue, settleReturn } from "@/lib/sale-returns";

const inputCls =
  "h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const newKey = () => crypto.randomUUID().replaceAll("-", "");

export type SaleReturnFormLot = {
  saleLineId: string;
  lineNo: number;
  productName: string;
  unitName: string;
  batchId: string;
  lotNumber: string | null;
  expiryDate: string | null;
  sold: number;
  returned: number;
};

export type SaleReturnFormLine = {
  saleLineId: string;
  net: number;
  quantity: number;
  returned: number;
};

type ApiError = {
  error?: { message?: string; details?: { path?: string; message?: string }[] };
} | null;

const keyOf = (l: { saleLineId: string; batchId: string }) => `q-${l.saleLineId}-${l.batchId}`;

/** A quantity as typed: a whole number from 1 up to what can still come back, else null. */
function typed(raw: string, max: number): number | null {
  if (!/^\d{1,6}$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= max ? n : null;
}

/**
 * D01 §6.4 "Sell Return": enter how many units of each sold lot come back. The values shown
 * use the server's rules (D95, D96); the server decides and checks again at commit.
 */
export function SaleReturnForm(props: {
  saleId: string;
  invoiceNo: string;
  due: number;
  lines: SaleReturnFormLine[];
  lots: SaleReturnFormLot[];
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(newKey);

  const rows = props.lots.map((l) => {
    const left = l.sold - l.returned;
    const raw = (qty[keyOf(l)] ?? "").trim();
    return { ...l, left, raw, n: raw === "" ? 0 : typed(raw, left) };
  });
  // D95: each sale line is valued over all its lots at once, then shared out by units.
  const amount = new Map<string, number>();
  for (const line of props.lines) {
    const mine = rows.filter((r) => r.saleLineId === line.saleLineId && r.n);
    const units = mine.reduce((a, r) => a + (r.n ?? 0), 0);
    if (!units) continue;
    const value = saleReturnValue(line.net, line.quantity, line.returned, units);
    const parts = allocate(
      value,
      mine.map((r) => r.n ?? 0),
    );
    mine.forEach((r, i) => amount.set(keyOf(r), parts[i]!));
  }
  const total = [...amount.values()].reduce((a, b) => a + b, 0);
  const settled = total > 0 ? settleReturn(total, props.due) : { credit: 0, refund: 0 };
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
    for (const r of rows) {
      if (r.raw !== "" && r.n === null) {
        next[keyOf(r)] = t("saleReturns.err.quantity", {
          max: String(r.left),
          unit: r.unitName,
        });
      }
    }
    if (chosen.length === 0) next.lines = t("saleReturns.err.none");
    if (Object.keys(next).length) {
      setErrors({ ...next, form: t("contacts.formErrors") });
      const first = Object.keys(next)[0]!;
      const target = first === "lines" ? rows.find((r) => r.left > 0) : undefined;
      document.getElementById(target ? keyOf(target) : first)?.focus();
      return;
    }
    setErrors({});
    dialog.current?.showModal();
  }

  async function post() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/sales/${props.saleId}/returns`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({
          lines: chosen.map((r) => ({
            saleLineId: r.saleLineId,
            batchId: r.batchId,
            quantity: r.raw,
          })),
          refundMethod: method,
          refundReference: reference,
          note,
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { id: string };
        router.push(`/sales/returns/${body.id}?saved=created`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as ApiError;
      const list = Array.isArray(payload?.error?.details) ? payload.error.details : [];
      const next: Record<string, string> = {};
      for (const d of list) {
        if (!d.path) continue;
        const m = /^lines\.(\d+)\./.exec(d.path);
        const row = m ? chosen[Number(m[1])] : undefined;
        const path = row ? keyOf(row) : d.path;
        if (!next[path]) next[path] = d.message ?? "";
      }
      next.form =
        res.status === 422 && list.length
          ? t("contacts.formErrors")
          : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      // The refusal may come from a return someone else just made: a new attempt is a new request.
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
  const fieldErr = (path: string) =>
    errors[path] && (
      <p id={`${path}-err`} className="mt-1 text-xs text-danger">
        {errors[path]}
      </p>
    );
  return (
    <form onSubmit={check} noValidate className="flex flex-col gap-4">
      {errors.form && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
        </p>
      )}
      <section
        aria-labelledby="sr-lines"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6"
      >
        <h2 id="sr-lines" className="text-lg font-semibold text-navy">
          {t("saleReturns.lines")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("saleReturns.linesHint")}</p>
        {errors.lines && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {errors.lines}
          </p>
        )}
        <table id="sale-return-lines" className="mt-3 w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th scope="col" className={th}>
                {t("sales.line.product")}
              </th>
              <th scope="col" className={`${th} hidden text-right md:table-cell`}>
                {t("saleReturns.col.sold")}
              </th>
              <th scope="col" className={`${th} hidden text-right md:table-cell`}>
                {t("saleReturns.col.returned")}
              </th>
              <th scope="col" className={`${th} hidden text-right sm:table-cell`}>
                {t("saleReturns.col.canReturn")}
              </th>
              <th scope="col" className={`${th} w-24 sm:w-32`}>
                {t("saleReturns.col.quantity")}
              </th>
              <th scope="col" className={`${th} text-right`}>
                {t("saleReturns.col.amount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const id = keyOf(r);
              const err = errors[id];
              const value = amount.get(id);
              return (
                <tr key={id} data-lot={r.lotNumber ?? ""} className="border-b border-line/70">
                  <td data-col="product" className={td}>
                    <span className="font-medium">{r.productName}</span>
                    <span className="block text-xs text-muted">
                      {r.lotNumber ?? t("stock.noLot")} ·{" "}
                      {r.expiryDate ? formatDisplayDate(r.expiryDate) : t("stock.noExpiry")}
                    </span>
                    <span className="block text-xs text-muted tabular-nums sm:hidden">
                      {t("saleReturns.canReturnShort", {
                        quantity: String(r.left),
                        unit: r.unitName,
                      })}
                    </span>
                  </td>
                  <td className={`${td} hidden text-right tabular-nums md:table-cell`}>
                    {r.sold} {r.unitName}
                  </td>
                  <td className={`${td} hidden text-right tabular-nums md:table-cell`}>
                    {r.returned}
                  </td>
                  <td
                    data-col="returnable"
                    className={`${td} hidden text-right tabular-nums sm:table-cell`}
                  >
                    {r.left}
                  </td>
                  <td className={td}>
                    <label className="sr-only" htmlFor={id}>
                      {t("saleReturns.quantityOf", {
                        product: r.productName,
                        lot: r.lotNumber ?? t("stock.noLot"),
                      })}
                    </label>
                    <input
                      id={id}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={6}
                      disabled={r.left === 0}
                      value={qty[id] ?? ""}
                      onChange={(e) => {
                        setQty((prev) => ({ ...prev, [id]: e.target.value }));
                        clear(id);
                        clear("lines");
                      }}
                      aria-invalid={err ? true : undefined}
                      aria-describedby={err ? `${id}-err` : undefined}
                      className={`tabular-nums disabled:bg-slate-100 ${inputCls}`}
                    />
                    {fieldErr(id)}
                  </td>
                  <td data-col="amount" className={`${td} text-right tabular-nums`}>
                    {value ? formatTaka(value) : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl className="mt-4 ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm">
          <dt className="font-semibold text-navy">{t("saleReturns.total")}</dt>
          <dd data-total="return" className="text-right font-semibold text-navy tabular-nums">
            {formatTaka(total)}
          </dd>
          {settled.credit > 0 && (
            <>
              <dt className="text-muted">{t("saleReturns.credit")}</dt>
              <dd data-total="credit" className="text-right tabular-nums">
                {formatTaka(settled.credit)}
              </dd>
            </>
          )}
          <dt className="text-muted">{t("saleReturns.refund")}</dt>
          <dd data-total="refund" className="text-right font-semibold tabular-nums">
            {formatTaka(settled.refund)}
          </dd>
        </dl>
      </section>
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="text-sm font-medium" htmlFor="refundMethod">
              {t("saleReturns.field.method")}
            </label>
            <select
              id="refundMethod"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value as PaymentMethod);
                clear("refundMethod");
              }}
              aria-invalid={errors.refundMethod ? true : undefined}
              aria-describedby={errors.refundMethod ? "refundMethod-err" : undefined}
              className={`mt-1 ${inputCls}`}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`payments.method.${m}`)}
                </option>
              ))}
            </select>
            {fieldErr("refundMethod")}
          </div>
          <div>
            <label className="text-sm font-medium" htmlFor="refundReference">
              {t("payments.field.reference")}
            </label>
            <input
              id="refundReference"
              autoComplete="off"
              maxLength={60}
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
                clear("refundReference");
              }}
              aria-invalid={errors.refundReference ? true : undefined}
              aria-describedby={errors.refundReference ? "refundReference-err" : undefined}
              className={`mt-1 ${inputCls}`}
            />
            {fieldErr("refundReference")}
          </div>
          <div>
            <label className="text-sm font-medium" htmlFor="note">
              {t("saleReturns.field.note")}
            </label>
            <input
              id="note"
              autoComplete="off"
              maxLength={300}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                clear("note");
              }}
              aria-invalid={errors.note ? true : undefined}
              aria-describedby={errors.note ? "note-err" : undefined}
              className={`mt-1 ${inputCls}`}
            />
            {fieldErr("note")}
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">{t("saleReturns.hint")}</p>
      </section>
      <div className="flex flex-wrap justify-end gap-2">
        <Link
          href={`/sales/${props.saleId}`}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm leading-10"
        >
          {t("common.cancel")}
        </Link>
        <button
          type="submit"
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
        >
          <Undo2 aria-hidden className="size-4" />
          {t("saleReturns.post")}
        </button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="sr-confirm"
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5">
          <h2 id="sr-confirm" className="text-base font-semibold text-navy">
            {t("saleReturns.confirmTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted" data-confirm="text">
            {t("saleReturns.confirm", {
              units: String(chosen.reduce((sum, r) => sum + (r.n ?? 0), 0)),
              invoice: props.invoiceNo,
              amount: formatTaka(total),
            })}
          </p>
          {settled.refund > 0 && (
            <p className="mt-1 text-sm font-semibold" data-confirm="refund">
              {t("saleReturns.confirmRefund", {
                amount: formatTaka(settled.refund),
                method: t(`payments.method.${method}`),
              })}
            </p>
          )}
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
              {busy ? t("common.saving") : t("saleReturns.confirmYes")}
            </button>
          </div>
        </div>
      </dialog>
    </form>
  );
}
