"use client";

import { Banknote } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";

const inputCls =
  "mt-1 h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const labelCls = "text-sm font-medium";
const newKey = () => crypto.randomUUID().replaceAll("-", "");
const plain = (poisha: number) => formatTaka(poisha, { symbol: false }).replaceAll(",", "");

type ApiError = { error?: { message?: string; details?: unknown } } | null;
type Result = {
  refNo: string;
  amount: number;
  paid: { saleId: string; invoiceNo: string; amount: number }[];
  paidOpening: { id: string; refNo: string; amount: number }[];
  toAdvance: number;
  due: number;
  advance: number;
};

/**
 * D85/D86: receive money from a customer in one's own open register. With `sale` it pays that
 * sale only (D01 §5.2 "Add payment"); otherwise it pays the customer's due sales oldest first and
 * the rest becomes advance balance (D01 §3.5 "Pay"). The server decides; the figures shown here
 * are what the page knew when it was drawn.
 */
export function CustomerPaymentDialog(props: {
  customer: { id: string; name: string; due: number; advance: number };
  sale?: { id: string; invoiceNo: string; due: number };
  compact?: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const most = props.sale ? props.sale.due : props.customer.due;
  const blank = () => ({
    amount: most > 0 ? plain(most) : "",
    method: "cash" as PaymentMethod,
    reference: "",
    note: "",
  });
  const [v, setV] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Result | null>(null);
  // One key per opened dialog: a double click or a retry receives the money once.
  const [key, setKey] = useState(newKey);

  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[k];
      if (Object.keys(next).every((x) => x === "form")) delete next.form;
      return next;
    });
  };

  async function receive(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch("/api/v1/customer-payments", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({
          customerId: props.customer.id,
          saleId: props.sale?.id,
          ...v,
        }),
      });
      const payload = (await res.json().catch(() => null)) as (Result & ApiError) | null;
      if (res.ok && payload) {
        // The page is refreshed when the dialog closes: on a sale that is now paid the
        // button (and this dialog) would go away with the answer still unread.
        setDone(payload);
        return;
      }
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      const next: Record<string, string> = {};
      for (const d of list) if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
      next.form =
        res.status === 422 && list.length
          ? t("contacts.formErrors")
          : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) document.getElementById(`${uid}-${first}`)?.focus();
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  const field = (path: keyof typeof v) => ({
    id: `${uid}-${path}`,
    "aria-invalid": errors[path] ? (true as const) : undefined,
    "aria-describedby": errors[path] ? `${uid}-${path}-err` : undefined,
  });
  const errorOf = (path: keyof typeof v) =>
    errors[path] && (
      <p id={`${uid}-${path}-err`} className="mt-1 text-xs text-danger">
        {errors[path]}
      </p>
    );
  const label = t(props.sale ? "custPay.addPayment" : "custPay.receive");
  const who = props.sale ? props.sale.invoiceNo : props.customer.name;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setV(blank());
          setErrors({});
          setDone(null);
          setKey(newKey());
          dialog.current?.showModal();
        }}
        aria-label={`${label}: ${who}`}
        className={
          props.compact
            ? "h-8 rounded-md bg-emerald-700 px-2.5 text-xs font-semibold whitespace-nowrap text-white hover:bg-emerald-800"
            : "flex h-10 items-center gap-1.5 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800"
        }
      >
        {!props.compact && <Banknote aria-hidden className="size-4" />}
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        onClose={() => {
          if (done) router.refresh();
        }}
        className="m-auto w-[min(32rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        {done ? (
          <div className="p-5 text-left whitespace-normal" data-customer-payment="done">
            <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
              {t("custPay.done", { ref: done.refNo, amount: formatTaka(done.amount) })}
            </h2>
            <ul className="mt-3 space-y-1 text-sm">
              {done.paidOpening.map((p) => (
                <li key={p.id} data-paid={p.refNo} className="flex justify-between gap-3">
                  <span>{t("custPay.paidOpening", { ref: p.refNo })}</span>
                  <span className="font-semibold tabular-nums">{formatTaka(p.amount)}</span>
                </li>
              ))}
              {done.paid.map((p) => (
                <li key={p.saleId} data-paid={p.invoiceNo} className="flex justify-between gap-3">
                  <span>{t("custPay.paidSale", { invoice: p.invoiceNo })}</span>
                  <span className="font-semibold tabular-nums">{formatTaka(p.amount)}</span>
                </li>
              ))}
              {done.toAdvance > 0 && (
                <li data-paid="advance" className="flex justify-between gap-3">
                  <span>{t("custPay.toAdvance")}</span>
                  <span className="font-semibold tabular-nums">{formatTaka(done.toAdvance)}</span>
                </li>
              )}
            </ul>
            <p className="mt-3 text-sm text-muted" data-customer-payment="after">
              {t("custPay.after", {
                due: formatTaka(done.due),
                advance: formatTaka(done.advance),
              })}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                autoFocus
                onClick={() => dialog.current?.close()}
                className="h-9 rounded-md bg-navy px-4 text-sm font-semibold text-white"
              >
                {t("custPay.close")}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={receive} noValidate className="p-5 text-left whitespace-normal">
            <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
              {label}: {who}
            </h2>
            <p className="mt-1 text-sm text-muted">
              {props.sale
                ? t("custPay.saleDue", {
                    name: props.customer.name,
                    amount: formatTaka(props.sale.due),
                  })
                : t("custPay.customerDue", {
                    due: formatTaka(props.customer.due),
                    advance: formatTaka(props.customer.advance),
                  })}
            </p>
            {!props.sale && <p className="mt-1 text-xs text-muted">{t("custPay.hint")}</p>}
            {errors.form && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {errors.form}
              </p>
            )}
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor={`${uid}-amount`}>
                  {t("payments.field.amount")}
                </label>
                <input
                  {...field("amount")}
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={14}
                  value={v.amount}
                  onChange={(e) => set("amount", e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
                {errorOf("amount")}
              </div>
              <div>
                <label className={labelCls} htmlFor={`${uid}-method`}>
                  {t("payments.field.method")}
                </label>
                <select
                  {...field("method")}
                  value={v.method}
                  onChange={(e) => set("method", e.target.value as PaymentMethod)}
                  className={inputCls}
                >
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {t(`payments.method.${m}`)}
                    </option>
                  ))}
                </select>
                {errorOf("method")}
              </div>
              <div>
                <label className={labelCls} htmlFor={`${uid}-reference`}>
                  {t("payments.field.reference")}
                </label>
                <input
                  {...field("reference")}
                  autoComplete="off"
                  maxLength={60}
                  value={v.reference}
                  onChange={(e) => set("reference", e.target.value)}
                  className={inputCls}
                />
                {errorOf("reference")}
              </div>
              <div>
                <label className={labelCls} htmlFor={`${uid}-note`}>
                  {t("payments.field.note")}
                </label>
                <input
                  {...field("note")}
                  autoComplete="off"
                  maxLength={300}
                  value={v.note}
                  onChange={(e) => set("note", e.target.value)}
                  className={inputCls}
                />
                {errorOf("note")}
              </div>
            </div>
            <p className="mt-3 text-xs text-muted">{t("custPay.register")}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => dialog.current?.close()}
                className="h-9 rounded-md border border-line px-4 text-sm"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="h-9 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
              >
                {busy ? t("common.saving") : t("custPay.save")}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
