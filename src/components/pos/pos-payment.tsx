"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { formatTaka, type Poisha } from "@/lib/money";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/payments";
import { paymentSummary, type CartCustomer, type PaymentRow } from "@/lib/pos-cart";
import { MAX_SALE_PAYMENTS } from "@/lib/sales";

const field =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const label = "mb-1 block text-sm font-semibold";

/** Keys closer together than this are a scanner, not a person. */
const SCAN_GAP_MS = 50;
const SCAN_MIN_KEYS = 6;

type Notes = { note: string; staffNote: string };
type Props = {
  total: Poisha;
  items: number;
  customer: CartCustomer;
  initial: { rows: PaymentRow[]; note: string; staffNote: string };
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onFinalize: (rows: PaymentRow[], notes: Notes) => void;
};

/**
 * The Payment dialog (S17, D67). Nothing is posted until "Finalize payment" is pressed with the
 * mouse, a touch or Space: Enter never posts, because a scanner ends every code with Enter. A
 * code scanned while the dialog is open is taken back out of the field it landed in.
 */
export function PaymentDialog(props: Props) {
  const { total, items, customer, initial, busy, error, onClose, onFinalize } = props;
  const uid = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<PaymentRow[]>(initial.rows);
  const [note, setNote] = useState(initial.note);
  const [staffNote, setStaffNote] = useState(initial.staffNote);
  const [tried, setTried] = useState(false);
  // A run of fast keys: when it started, how many, and the fields as they were before it.
  const burst = useRef<({ last: number; count: number; rows: PaymentRow[] } & Notes) | null>(null);
  const latest = useRef({ rows, note, staffNote });
  useEffect(() => {
    latest.current = { rows, note, staffNote };
  }, [rows, note, staffNote]);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const first = dialog?.querySelector<HTMLInputElement>("input[data-amount]");
    if (first) {
      first.focus();
      first.select();
    } else dialog?.querySelector<HTMLButtonElement>("button[data-add]")?.focus();
  }, []);

  const summary = paymentSummary(total, rows, customer);
  // D87: a named customer's advance balance can pay.
  const advance = customer.isDefault ? 0 : (customer.advance ?? 0);
  const blocked = Object.keys(summary.errors).length > 0;
  const shown = tried ? summary.errors : {};

  function change(key: string, patch: Partial<PaymentRow>) {
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function addRow() {
    if (rows.length >= MAX_SALE_PAYMENTS) return;
    const used = new Set<string>(rows.map((r) => r.method));
    const method: PaymentMethod = used.has("cash")
      ? (PAYMENT_METHODS.find((m) => !used.has(m)) ?? "card")
      : "cash";
    const rest = Math.max(summary.balance, 0);
    setRows([
      ...rows,
      {
        key: crypto.randomUUID(),
        method,
        amount: rest > 0 ? `${Math.floor(rest / 100)}.${String(rest % 100).padStart(2, "0")}` : "",
        reference: "",
        note: "",
      },
    ]);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDialogElement>) {
    const now = performance.now();
    if (e.key === "Enter") {
      const scanned = burst.current && burst.current.count >= SCAN_MIN_KEYS;
      const fast = burst.current && now - burst.current.last <= SCAN_GAP_MS;
      if (scanned && fast && burst.current) {
        // A barcode: put the fields back as they were before it.
        setRows(burst.current.rows);
        setNote(burst.current.note);
        setStaffNote(burst.current.staffNote);
      }
      burst.current = null;
      // Enter adds a line in the note and does nothing anywhere else.
      if (!(e.target instanceof HTMLTextAreaElement) || (scanned && fast)) e.preventDefault();
      return;
    }
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (burst.current && now - burst.current.last <= SCAN_GAP_MS) {
      burst.current.last = now;
      burst.current.count += 1;
    } else {
      burst.current = { last: now, count: 1, ...latest.current };
    }
  }

  function finalize() {
    if (busy) return;
    setTried(true);
    if (blocked) return;
    onFinalize(rows, { note, staffNote });
  }

  const line = "flex items-baseline justify-between gap-3 py-1";
  return (
    <dialog
      ref={ref}
      id="pos-payment"
      aria-labelledby={`${uid}-title`}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        // Escape closes, but never while the sale is being saved.
        if (busy) e.preventDefault();
      }}
      onClose={onClose}
      className="m-auto max-h-[94dvh] w-[min(56rem,96vw)] overflow-y-auto rounded-xl p-4 backdrop:bg-black/50 sm:p-5"
    >
      <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
        {t("pos.payment")}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {customer.name}
        {customer.isDefault ? "" : ` (${customer.code})`}
        {advance > 0 && (
          <span id="pos-payment-advance" className="ml-2 font-semibold text-emerald-800">
            {t("pos.payment.advanceBalance", { amount: formatTaka(advance) })}
          </span>
        )}
      </p>

      <div className="mt-4 grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="space-y-3">
          {rows.length === 0 && (
            <p id="pos-payment-none" className="rounded-md bg-amber-50 px-3 py-2 text-sm">
              {t("pos.payment.none")}
            </p>
          )}
          {rows.map((r, i) => {
            const n = String(i + 1);
            const bad = shown[r.key];
            return (
              <fieldset
                key={r.key}
                data-payment={n}
                className="rounded-lg border border-line p-3"
                disabled={busy}
              >
                <legend className="px-1 text-sm font-semibold text-navy">
                  {t("pos.payment.row", { n })}
                </legend>
                <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                  <div>
                    <label className={label} htmlFor={`${uid}-a-${r.key}`}>
                      {t("pos.payment.amount")}
                    </label>
                    <input
                      id={`${uid}-a-${r.key}`}
                      data-amount
                      inputMode="decimal"
                      autoComplete="off"
                      className={`${field} text-right tabular-nums`}
                      value={r.amount}
                      aria-invalid={bad ? true : undefined}
                      aria-describedby={bad ? `${uid}-e-${r.key}` : undefined}
                      onChange={(e) => change(r.key, { amount: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className={label} htmlFor={`${uid}-m-${r.key}`}>
                      {t("pos.payment.method")}
                    </label>
                    <select
                      id={`${uid}-m-${r.key}`}
                      className={field}
                      value={r.method}
                      onChange={(e) =>
                        change(r.key, { method: e.target.value as PaymentRow["method"] })
                      }
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {t(`payments.method.${m}`)}
                        </option>
                      ))}
                      {(advance > 0 || r.method === "advance") && (
                        <option value="advance">
                          {t("pos.payment.advanceOption", { amount: formatTaka(advance) })}
                        </option>
                      )}
                    </select>
                  </div>
                  <div>
                    <label className={label} htmlFor={`${uid}-r-${r.key}`}>
                      {t("pos.payment.reference")}
                    </label>
                    <input
                      id={`${uid}-r-${r.key}`}
                      autoComplete="off"
                      maxLength={100}
                      className={field}
                      value={r.reference}
                      onChange={(e) => change(r.key, { reference: e.target.value })}
                    />
                  </div>
                  <button
                    type="button"
                    aria-label={t("pos.payment.remove", { n })}
                    title={t("pos.payment.remove", { n })}
                    onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
                    className="grid h-10 w-10 place-items-center rounded-md border border-line text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <div className="mt-3">
                  <label className={label} htmlFor={`${uid}-n-${r.key}`}>
                    {t("pos.payment.rowNote")}
                  </label>
                  <input
                    id={`${uid}-n-${r.key}`}
                    data-payment-note
                    autoComplete="off"
                    maxLength={200}
                    className={field}
                    value={r.note ?? ""}
                    onChange={(e) => change(r.key, { note: e.target.value })}
                  />
                </div>
                {bad && (
                  <p id={`${uid}-e-${r.key}`} className="mt-1 text-sm text-danger">
                    {bad}
                  </p>
                )}
              </fieldset>
            );
          })}
          <button
            type="button"
            data-add
            disabled={busy || rows.length >= MAX_SALE_PAYMENTS}
            onClick={addRow}
            className="inline-flex h-10 items-center gap-2 rounded-md border border-line px-3 text-sm font-semibold hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t("pos.payment.add")}
          </button>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor={`${uid}-note`}>
                {t("pos.payment.note")}
              </label>
              <textarea
                id={`${uid}-note`}
                rows={2}
                maxLength={300}
                disabled={busy}
                aria-describedby={`${uid}-note-hint`}
                className={`${field} h-auto py-2`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <p id={`${uid}-note-hint`} className="mt-1 text-xs text-muted">
                {t("pos.payment.noteHint")}
              </p>
            </div>
            <div>
              <label className={label} htmlFor={`${uid}-staff`}>
                {t("pos.payment.staffNote")}
              </label>
              <textarea
                id={`${uid}-staff`}
                rows={2}
                maxLength={300}
                disabled={busy}
                aria-describedby={`${uid}-staff-hint`}
                className={`${field} h-auto py-2`}
                value={staffNote}
                onChange={(e) => setStaffNote(e.target.value)}
              />
              <p id={`${uid}-staff-hint`} className="mt-1 text-xs text-muted">
                {t("pos.payment.staffNoteHint")}
              </p>
            </div>
          </div>
        </div>

        <dl
          id="pos-payment-summary"
          aria-live="polite"
          className="h-fit rounded-lg bg-navy p-4 text-sm text-white"
        >
          <div className={line}>
            <dt>{t("pos.payment.items")}</dt>
            <dd className="tabular-nums" data-figure="items">
              {String(items)}
            </dd>
          </div>
          <div className={line}>
            <dt>{t("pos.payment.payable")}</dt>
            <dd className="text-lg font-bold tabular-nums" data-figure="payable">
              {formatTaka(total)}
            </dd>
          </div>
          <div className={line}>
            <dt>{t("pos.payment.paying")}</dt>
            <dd className="tabular-nums" data-figure="paying">
              {formatTaka(summary.paying)}
            </dd>
          </div>
          <div className={line}>
            <dt>{t("pos.payment.change")}</dt>
            <dd className="tabular-nums" data-figure="change">
              {formatTaka(summary.change)}
            </dd>
          </div>
          <div className={line}>
            <dt>{t("pos.payment.balance")}</dt>
            <dd className="tabular-nums" data-figure="balance">
              {formatTaka(summary.balance)}
            </dd>
          </div>
        </dl>
      </div>

      {(shown.payments || error) && (
        <p id="pos-payment-error" role="alert" className="mt-3 text-sm font-semibold text-danger">
          {shown.payments ?? error}
        </p>
      )}
      <p className="mt-3 text-xs text-muted">{t("pos.payment.enterHint")}</p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => ref.current?.close()}
          className="h-11 rounded-md border border-line px-4 text-sm font-semibold hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          id="pos-finalize"
          disabled={busy}
          onClick={finalize}
          className="h-11 rounded-md bg-success px-5 text-sm font-semibold text-white hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? t("pos.payment.posting") : t("pos.payment.finalize")}
        </button>
      </div>
    </dialog>
  );
}
