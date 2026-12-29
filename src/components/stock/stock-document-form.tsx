"use client";

import { Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import {
  ADJUSTMENT_DIRECTIONS,
  MAX_DOCUMENT_LINES,
  REASONS_OF,
  type AdjustmentDirection,
  type AdjustmentReason,
} from "@/lib/stock-documents";
import type { LotOption } from "@/server/domain/stock-lots";

export type DocumentFormLine = { lot: LotOption; quantity: string };
type Place = { id: string; name: string };
type Common = {
  /** Set while a saved document is edited; its location then stays. */
  edit?: { id: string; version: number };
  /** Locations the user works in. */
  branches: Place[];
  branchId: string;
  note: string;
  lines: DocumentFormLine[];
};
type Props = Common &
  (
    | { kind: "transfer"; targets: Place[]; toBranchId: string }
    | {
        kind: "adjustment";
        direction: AdjustmentDirection;
        reason: AdjustmentReason | "";
        /** The user's own adjustments apply at once. */
        appliesAtOnce: boolean;
      }
  );

const inputCls =
  "h-10 w-full min-w-0 rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";
const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6";
const labelCls = "mb-1 block text-sm font-semibold";
const newKey = () => crypto.randomUUID().replaceAll("-", "");

function LotFacts({ lot }: { lot: LotOption }) {
  return (
    <span className="text-xs text-muted tabular-nums">
      {lot.lotNumber ? t("stockDoc.lot", { lot: lot.lotNumber }) : t("stock.noLot")}
      {" · "}
      <span className={lot.expiry === "expired" ? "font-semibold text-danger" : ""}>
        {lot.expiryDate
          ? `${t(lot.expiry === "expired" ? "held.expired" : "held.exp")} ${formatDisplayDate(lot.expiryDate)}`
          : t("stock.noExpiry")}
      </span>
      {" · "}
      {t("stockDoc.inStock", { quantity: String(lot.quantity), unit: lot.unitName })}
      {lot.position && ` · ${t("stockDoc.shelf", { place: lot.position })}`}
    </span>
  );
}

/** Add or edit a stock transfer or a stock adjustment: the location, the lots and their units. */
export function StockDocumentForm(props: Props) {
  const router = useRouter();
  const uid = useId();
  const transfer = props.kind === "transfer";
  const [branchId, setBranchId] = useState(props.branchId);
  const [toBranchId, setToBranchId] = useState(transfer ? props.toBranchId : "");
  const [direction, setDirection] = useState<AdjustmentDirection>(
    transfer ? "decrease" : props.direction,
  );
  const [reason, setReason] = useState<AdjustmentReason | "">(transfer ? "" : props.reason);
  const [note, setNote] = useState(props.note);
  const [lines, setLines] = useState(props.lines);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One key per form: a double click or a retry after a lost answer saves only once.
  const [key] = useState(newKey);
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<LotOption[]>([]);
  const [status, setStatus] = useState("");
  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const use = transfer ? "transfer" : direction;
  const path = transfer ? "/stock-transfers" : "/stock-adjustments";

  const clear = (...paths: string[]) =>
    setErrors((prev) => {
      const next = { ...prev };
      for (const p of paths) delete next[p];
      if (Object.keys(next).every((k) => k === "form")) delete next.form;
      return next;
    });
  /** Lots belong to a location and a direction, so the list starts again when these change. */
  function restart() {
    seq.current++;
    setLines([]);
    setResults([]);
    setTerm("");
    setErrors({});
    setStatus(lines.length ? t("stockDoc.restarted") : "");
  }

  function add(lot: LotOption) {
    if (lines.some((l) => l.lot.batchId === lot.batchId)) {
      setStatus(t("stockDoc.already", { name: lot.productName }));
      return;
    }
    if (lines.length >= MAX_DOCUMENT_LINES) {
      setStatus(t("stockDoc.max", { n: String(MAX_DOCUMENT_LINES) }));
      return;
    }
    setLines((prev) => [...prev, { lot, quantity: "" }]);
    clear("lines");
    seq.current++; // drop any search still in flight
    setTerm("");
    setResults([]);
    setStatus(t("purchases.search.added", { name: lot.productName }));
    searchRef.current?.focus();
  }

  async function find(extra: Record<string, string>): Promise<LotOption[] | null> {
    const mine = ++seq.current;
    try {
      const res = await fetch(
        `/api/v1/stock/lots?${new URLSearchParams({ branchId, use, ...extra }).toString()}`,
      );
      if (!res.ok) throw new Error(String(res.status));
      const { items } = (await res.json()) as { items: LotOption[] };
      return mine === seq.current ? items : null;
    } catch {
      if (mine === seq.current) {
        setResults([]);
        setStatus(t("users.genericError"));
      }
      return null;
    }
  }
  async function search(text: string, pickExact: boolean) {
    const q = text.trim();
    if (!q) return;
    const items = await find({ q });
    if (!items) return;
    // A scanned code with one lot goes straight on the list; with several the user picks.
    const exact = items.filter((i) => i.exact);
    if (pickExact && exact.length === 1) return add(exact[0]!);
    setResults(items);
    setStatus(
      items.length
        ? t("stockDoc.found", { n: String(items.length) })
        : t(transfer ? "stockDoc.noneTransfer" : "stockDoc.none"),
    );
  }
  async function addExpired() {
    const items = await find({ expired: "1" });
    if (!items) return;
    const fresh = items
      .filter((i) => !lines.some((l) => l.lot.batchId === i.batchId))
      .slice(0, MAX_DOCUMENT_LINES - lines.length);
    setLines((prev) => [...prev, ...fresh.map((lot) => ({ lot, quantity: String(lot.quantity) }))]);
    if (fresh.length) clear("lines");
    setResults([]);
    setStatus(
      fresh.length
        ? t("stockDoc.expiredAdded", { n: String(fresh.length) })
        : t("stockDoc.expiredNone"),
    );
  }

  // Search as the user types, after a short pause.
  useEffect(() => {
    if (!term.trim()) return;
    const timer = setTimeout(() => void search(term, false), 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `search` only reads this render's values
  }, [term]);

  async function save(send: boolean) {
    setBusy(true);
    setErrors({});
    const body = {
      ...(transfer
        ? { fromBranchId: branchId, toBranchId, ...(props.edit ? {} : { send }) }
        : { branchId, direction, reason }),
      note,
      lines: lines.map((l) => ({ batchId: l.lot.batchId, quantity: l.quantity })),
      ...(props.edit ? { version: props.edit.version } : {}),
    };
    try {
      const res = await fetch(`/api/v1${path}${props.edit ? `/${props.edit.id}` : ""}`, {
        method: props.edit ? "PATCH" : "POST",
        headers: { "content-type": "application/json", "idempotency-key": key },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const saved = (await res.json()) as { id: string; status: string };
        router.push(`${path}/${saved.id}?saved=${props.edit ? "updated" : saved.status}`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      const next: Record<string, string> = {};
      for (const d of list) if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
      next.form = list.length
        ? t("contacts.formErrors")
        : payload?.error?.code === "STALE"
          ? t("settings.stale")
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

  const field = (name: string) => ({
    id: `${uid}-${name}`,
    "aria-invalid": errors[name] ? (true as const) : undefined,
    "aria-describedby": errors[name] ? `${uid}-${name}-err` : undefined,
  });
  const errorOf = (name: string) =>
    errors[name] && (
      <p id={`${uid}-${name}-err`} className="mt-1 text-xs text-danger">
        {errors[name]}
      </p>
    );
  const select = (
    name: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: { value: string; label: string }[],
    disabled = false,
  ) => (
    <div>
      <label htmlFor={`${uid}-${name}`} className={labelCls}>
        {label}
      </label>
      <select
        {...field(name)}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          clear(name);
          onChange(e.target.value);
        }}
        className={inputCls}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {errorOf(name)}
    </div>
  );
  const places = (list: Place[]) => list.map((b) => ({ value: b.id, label: b.name }));
  const total = lines.reduce(
    (n, l) => n + (/^\d{1,7}$/.test(l.quantity.trim()) ? Number(l.quantity) : 0),
    0,
  );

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
      <section className={`${card} border-t-4 border-t-brand-blue`}>
        <h2 className="text-lg font-semibold text-navy">{t("stockDoc.details")}</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {select(
            transfer ? "fromBranchId" : "branchId",
            t(transfer ? "transfers.field.from" : "purchases.filter.location"),
            branchId,
            (v) => {
              setBranchId(v);
              if (v === toBranchId) setToBranchId("");
              restart();
            },
            places(props.branches),
            Boolean(props.edit),
          )}
          {props.kind === "transfer" &&
            select("toBranchId", t("transfers.field.to"), toBranchId, setToBranchId, [
              { value: "", label: t("transfers.field.choose") },
              ...places(props.targets.filter((b) => b.id !== branchId)),
            ])}
          {!transfer &&
            select(
              "direction",
              t("adjustments.field.direction"),
              direction,
              (v) => {
                setDirection(v as AdjustmentDirection);
                setReason("");
                restart();
              },
              ADJUSTMENT_DIRECTIONS.map((d) => ({
                value: d,
                label: t(`adjustments.direction.${d}`),
              })),
            )}
          {!transfer &&
            select("reason", t("held.field.reason"), reason, (v) => setReason(v as typeof reason), [
              { value: "", label: t("adjustments.field.chooseReason") },
              ...REASONS_OF[direction].map((r) => ({
                value: r,
                label: t(`adjustments.reason.${r}`),
              })),
            ])}
          <div className="sm:col-span-2 lg:col-span-3">
            <label htmlFor={`${uid}-note`} className={labelCls}>
              {t("stockDoc.note")}
            </label>
            <input
              {...field("note")}
              value={note}
              maxLength={300}
              autoComplete="off"
              onChange={(e) => {
                setNote(e.target.value);
                clear("note");
              }}
              className={inputCls}
            />
            {errorOf("note")}
          </div>
        </div>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-navy">{t("stockDoc.medicines")}</h2>
          {reason === "expired" && (
            <button
              type="button"
              onClick={() => void addExpired()}
              className="h-9 rounded-md border border-line bg-white px-3 text-sm font-semibold hover:bg-slate-50"
            >
              {t("stockDoc.addExpired")}
            </button>
          )}
        </div>
        <form
          role="search"
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search(term, true);
          }}
        >
          <label className="sr-only" htmlFor={`${uid}-lines`}>
            {t("stockDoc.search")}
          </label>
          <input
            {...field("lines")}
            ref={searchRef}
            type="search"
            autoComplete="off"
            maxLength={100}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              if (!e.target.value.trim()) {
                seq.current++;
                setResults([]);
                setStatus("");
              }
            }}
            placeholder={t("stockDoc.placeholder")}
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
        {results.length > 0 && (
          <ul
            aria-label={t("stockDoc.results")}
            className="mt-1 max-h-80 divide-y divide-line/70 overflow-y-auto rounded-md border border-line"
          >
            {results.map((lot) => (
              <li key={lot.batchId}>
                <button
                  type="button"
                  onClick={() => add(lot)}
                  className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-blue-50"
                >
                  <span>
                    <span className="font-medium">{lot.productName}</span>
                    {lot.genericName && <span className="text-muted"> · {lot.genericName}</span>}
                  </span>
                  <LotFacts lot={lot} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {lines.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
            {t("stockDoc.empty")}
          </p>
        ) : (
          <ol aria-label={t("stockDoc.medicines")} className="mt-3 divide-y divide-line/70">
            {lines.map((l, i) => {
              const name = `lines.${i}.quantity`;
              return (
                <li
                  key={l.lot.batchId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto]"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium break-words">{l.lot.productName}</p>
                    <LotFacts lot={l.lot} />
                  </div>
                  <div className="col-start-1 sm:col-start-2">
                    <label className="flex items-center gap-2 text-sm">
                      <span className="sr-only">
                        {t("stockDoc.quantityOf", {
                          name: l.lot.productName,
                          lot: l.lot.lotNumber ?? t("held.noLot"),
                        })}
                      </span>
                      <input
                        {...field(name)}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={7}
                        value={l.quantity}
                        onChange={(e) => {
                          const quantity = e.target.value;
                          setLines((prev) =>
                            prev.map((x, n) => (n === i ? { ...x, quantity } : x)),
                          );
                          clear(name);
                        }}
                        className="h-10 w-24 shrink-0 rounded-md border border-line bg-white px-3 text-right text-sm tabular-nums outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger"
                      />
                      <span className="min-w-0 truncate text-muted" title={l.lot.unitName}>
                        {l.lot.unitName}
                      </span>
                    </label>
                    {errorOf(name)}
                  </div>
                  <button
                    type="button"
                    aria-label={t("stockDoc.remove", { name: l.lot.productName })}
                    onClick={() => {
                      setLines((prev) => prev.filter((_, n) => n !== i));
                      setErrors({});
                    }}
                    className="col-start-2 row-start-1 grid size-10 place-items-center rounded-md border border-line text-danger hover:bg-red-50 sm:col-start-3"
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {lines.length > 0 && (
          <p className="mt-2 text-right text-sm">
            <span className="text-muted">{t("stockDoc.total")}: </span>
            <span data-sum="units" className="font-semibold tabular-nums">
              {total}
            </span>
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto max-w-xl text-sm text-muted">
          {transfer
            ? t("transfers.saveHint")
            : t(props.appliesAtOnce ? "adjustments.applyHint" : "adjustments.waitHint")}
        </p>
        <Link
          href={props.edit ? `${path}/${props.edit.id}` : path}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm leading-10"
        >
          {t("common.cancel")}
        </Link>
        <button
          type="button"
          disabled={busy}
          onClick={() => void save(false)}
          className={`h-10 rounded-md px-4 text-sm font-semibold disabled:opacity-60 ${
            transfer && !props.edit
              ? "border border-line bg-white text-navy hover:bg-slate-50"
              : "bg-blue-700 text-white hover:bg-blue-800"
          }`}
        >
          {busy
            ? t("common.saving")
            : props.edit
              ? t("stockDoc.saveChanges")
              : transfer
                ? t("transfers.savePending")
                : t(props.appliesAtOnce ? "adjustments.apply" : "adjustments.ask")}
        </button>
        {transfer && !props.edit && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(true)}
            className="h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
          >
            {t("transfers.saveSend")}
          </button>
        )}
      </div>
    </div>
  );
}
