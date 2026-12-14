"use client";

import { Banknote, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { parseDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";

const inputCls =
  "mt-1 h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const labelCls = "text-sm font-medium";
const newKey = () => crypto.randomUUID().replaceAll("-", "");
const plain = (poisha: number) => formatTaka(poisha, { symbol: false }).replaceAll(",", "");

type ApiError = { error?: { message?: string; details?: unknown } } | null;

function readErrors(status: number, payload: ApiError): Record<string, string> {
  const list = Array.isArray(payload?.error?.details)
    ? (payload.error.details as { path?: string; message?: string }[])
    : [];
  const next: Record<string, string> = {};
  for (const d of list) if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
  next.form =
    status === 422 && list.length
      ? t("contacts.formErrors")
      : (payload?.error?.message ?? t("users.genericError"));
  return next;
}

/**
 * D01 §5.3 "Add payment" for one purchase, or D01 §3.5 "Pay" for a supplier (the amount is
 * then spread over the unpaid purchases, oldest first). The server refuses more than is due.
 */
export function PaymentDialog(props: {
  /** Where the payment is posted. */
  endpoint: string;
  /** Who or what is paid: a purchase reference or a supplier name. */
  name: string;
  kind: "purchase" | "supplier";
  /** Poisha still due. */
  due: number;
  /** Today, DD-MM-YYYY (business time zone). */
  today: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const blank = () => ({
    amount: plain(props.due),
    method: "cash" as PaymentMethod,
    paidOn: props.today,
    reference: "",
    note: "",
  });
  const [v, setV] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One key per opened dialog: a double click or a retry pays only once.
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

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    let paidOn = "";
    try {
      paidOn = parseDisplayDate(v.paidOn);
    } catch {
      setErrors({ paidOn: t("payments.err.date"), form: t("contacts.formErrors") });
      document.getElementById(`${uid}-paidOn`)?.focus();
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(props.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify({ ...v, paidOn }),
      });
      if (res.ok) {
        dialog.current?.close();
        router.refresh();
        return;
      }
      const next = readErrors(res.status, (await res.json().catch(() => null)) as ApiError);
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
  const label = t(props.kind === "supplier" ? "payments.pay" : "payments.add");

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setV(blank());
          setErrors({});
          setKey(newKey());
          dialog.current?.showModal();
        }}
        aria-label={`${label}: ${props.name}`}
        className={
          props.compact
            ? "h-8 rounded-md bg-emerald-700 px-2.5 text-xs font-semibold text-white hover:bg-emerald-800"
            : "flex h-10 items-center gap-1.5 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800"
        }
      >
        {!props.compact && <Banknote aria-hidden className="size-4" />}
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(32rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={pay} noValidate className="p-5 text-left whitespace-normal">
          <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
            {label}: {props.name}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {t(props.kind === "supplier" ? "payments.dueSupplier" : "payments.duePurchase", {
              amount: formatTaka(props.due),
            })}
          </p>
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
              <label className={labelCls} htmlFor={`${uid}-paidOn`}>
                {t("payments.field.paidOn")}
              </label>
              <input
                {...field("paidOn")}
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                placeholder="DD-MM-YYYY"
                value={v.paidOn}
                onChange={(e) => set("paidOn", e.target.value)}
                className={`${inputCls} tabular-nums`}
              />
              {errorOf("paidOn")}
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
            <div className="sm:col-span-2">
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
              className="h-9 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {busy ? t("common.saving") : t("payments.save")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** Undo a payment with an opposite entry; the reason is kept with it. */
export function ReversePaymentButton(props: { id: string; amount: number; paidOn: string }) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = t("payments.reverseWhat", {
    amount: formatTaka(props.amount),
    date: props.paidOn,
  });

  async function reverse(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/supplier-payments/${props.id}/reverse`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (res.ok) {
        dialog.current?.close();
        router.refresh();
        return;
      }
      const next = readErrors(res.status, (await res.json().catch(() => null)) as ApiError);
      setError(next.reason ?? next.form ?? t("users.genericError"));
      document.getElementById(`${uid}-reason`)?.focus();
    } catch {
      setError(t("users.genericError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setReason("");
          setError(null);
          dialog.current?.showModal();
        }}
        aria-label={`${t("payments.reverse")}: ${what}`}
        className="inline-flex h-8 items-center gap-1 rounded-md border border-line bg-white px-2.5 text-xs font-semibold text-danger hover:bg-red-50"
      >
        <Undo2 aria-hidden className="size-3.5" />
        {t("payments.reverse")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={reverse} noValidate className="p-5 text-left whitespace-normal">
          <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
            {t("payments.reverseTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted">{t("payments.reverseConfirm", { what })}</p>
          <label className={`${labelCls} mt-4 block`} htmlFor={`${uid}-reason`}>
            {t("payments.field.reason")}
          </label>
          <input
            id={`${uid}-reason`}
            autoComplete="off"
            maxLength={300}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${uid}-err` : undefined}
            className={inputCls}
          />
          {error && (
            <p id={`${uid}-err`} role="alert" className="mt-1 text-sm text-danger">
              {error}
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
              type="submit"
              disabled={busy}
              className="h-9 rounded-md bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t("payments.reverse")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
