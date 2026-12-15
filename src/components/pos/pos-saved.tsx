"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { formatDisplayDateTime } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";

type SavedRow = {
  id: string;
  refNo: string;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  total: number;
  items: number;
  note: string | null;
};
type SaleRow = {
  id: string;
  invoiceNo: string;
  soldAt: string;
  customerName: string;
  total: number;
};
type Recent = { sales: SaleRow[]; quotations: SavedRow[]; drafts: SavedRow[] };
type Tab = "sales" | "quotations" | "drafts";

const button =
  "h-9 rounded-md border border-line px-3 text-sm font-semibold text-blue-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return { ref, onClose };
}

/** D82: the caller's last sales, quotations and drafts at this location (S15 Recent Transactions). */
export function RecentDialog(props: {
  busy: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onPrintSale: (id: string, invoiceNo: string) => void;
  onPrintQuotation: (id: string, refNo: string) => void;
}) {
  const uid = useId();
  const { ref } = useModal(props.onClose);
  const [tab, setTab] = useState<Tab>("sales");
  const [data, setData] = useState<Recent | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/v1/pos/recent", { signal: c.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        setData((await res.json()) as Recent);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, []);
  const tabs: Tab[] = ["sales", "quotations", "drafts"];
  const rows = data ? data[tab] : [];
  return (
    <dialog
      ref={ref}
      id="pos-recent"
      aria-labelledby={`${uid}-title`}
      onClose={props.onClose}
      className="m-auto max-h-[94dvh] w-[min(46rem,96vw)] overflow-y-auto rounded-xl p-4 backdrop:bg-black/50 sm:p-5"
    >
      <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
        {t("pos.recent")}
      </h2>
      <div
        role="tablist"
        aria-label={t("pos.recent")}
        className="mt-3 flex gap-1 border-b border-line"
      >
        {tabs.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={`${uid}-tab-${k}`}
            aria-selected={tab === k}
            aria-controls={`${uid}-panel`}
            onClick={() => setTab(k)}
            className={`-mb-px rounded-t-md border px-3 py-2 text-sm font-semibold ${
              tab === k
                ? "border-line border-b-white bg-white text-navy"
                : "border-transparent text-muted hover:text-navy"
            }`}
          >
            {t(`pos.recent.${k}`)}
            {data ? ` (${data[k].length})` : ""}
          </button>
        ))}
      </div>
      <div
        id={`${uid}-panel`}
        role="tabpanel"
        aria-labelledby={`${uid}-tab-${tab}`}
        className="mt-3"
      >
        {failed && (
          <p role="alert" className="text-sm text-danger">
            {t("pos.recent.failed")}
          </p>
        )}
        {!data && !failed && <p className="text-sm text-muted">{t("pos.loading")}</p>}
        {data && rows.length === 0 && (
          <p className="text-sm text-muted">{t(`pos.recent.none.${tab}`)}</p>
        )}
        {data && rows.length > 0 && (
          <ul className="divide-y divide-line" data-recent={tab}>
            {tab === "sales"
              ? data.sales.map((s) => (
                  <li
                    key={s.id}
                    data-ref={s.invoiceNo}
                    className="flex flex-wrap items-center gap-2 py-2"
                  >
                    <span className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-auto">
                      <span className="font-semibold">{s.invoiceNo}</span>{" "}
                      <span className="text-muted">
                        {s.customerName} · {formatDisplayDateTime(new Date(s.soldAt))}
                      </span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums">
                      {formatTaka(s.total)}
                    </span>
                    <Link href={`/sales/${s.id}`} className={`${button} leading-9`}>
                      {t("pos.recent.view")}
                      <span className="sr-only"> {s.invoiceNo}</span>
                    </Link>
                    <button
                      type="button"
                      className={button}
                      onClick={() => props.onPrintSale(s.id, s.invoiceNo)}
                    >
                      {t("pos.recent.print")}
                      <span className="sr-only"> {s.invoiceNo}</span>
                    </button>
                  </li>
                ))
              : data[tab].map((d) => (
                  <li
                    key={d.id}
                    data-ref={d.refNo}
                    className="flex flex-wrap items-center gap-2 py-2"
                  >
                    <span className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-auto">
                      <span className="font-semibold">{d.refNo}</span>{" "}
                      <span className="text-muted">
                        {d.customerName} · {formatDisplayDateTime(new Date(d.updatedAt))}
                      </span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums">
                      {formatTaka(d.total)}
                    </span>
                    <button
                      type="button"
                      className={button}
                      disabled={props.busy}
                      onClick={() => props.onOpen(d.id)}
                    >
                      {t("pos.recent.open")}
                      <span className="sr-only"> {d.refNo}</span>
                    </button>
                    {tab === "quotations" && (
                      <button
                        type="button"
                        className={button}
                        onClick={() => props.onPrintQuotation(d.id, d.refNo)}
                      >
                        {t("pos.recent.print")}
                        <span className="sr-only"> {d.refNo}</span>
                      </button>
                    )}
                  </li>
                ))}
          </ul>
        )}
      </div>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="h-10 rounded-md border border-line px-4 text-sm font-semibold hover:bg-slate-50"
        >
          {t("common.close")}
        </button>
      </div>
    </dialog>
  );
}

/** D82: the caller's suspended sales here, to resume or delete. */
export function SuspendedDialog(props: {
  busy: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
  onChanged: () => void;
}) {
  const uid = useId();
  const { ref } = useModal(props.onClose);
  const [items, setItems] = useState<SavedRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<SavedRow | null>(null);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/v1/pos/suspended", { signal: c.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        setItems(((await res.json()) as { items: SavedRow[] }).items);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, []);
  async function remove(row: SavedRow) {
    setDeleting(row.id);
    setError(null);
    try {
      const res = await fetch(`/api/v1/sale-drafts/${row.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
      });
      if (!res.ok && res.status !== 404) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? t("users.genericError"));
        return;
      }
      setItems((all) => (all ?? []).filter((x) => x.id !== row.id));
      props.onChanged();
    } catch {
      setError(t("pos.saveCart.offline"));
    } finally {
      setDeleting(null);
      setConfirm(null);
    }
  }
  return (
    <dialog
      ref={ref}
      id="pos-suspended"
      aria-labelledby={`${uid}-title`}
      onClose={props.onClose}
      className="m-auto max-h-[94dvh] w-[min(42rem,96vw)] overflow-y-auto rounded-xl p-4 backdrop:bg-black/50 sm:p-5"
    >
      <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
        {t("pos.suspended.title")}
      </h2>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t("pos.recent.failed")}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {!items && !failed && <p className="mt-3 text-sm text-muted">{t("pos.loading")}</p>}
      {items && items.length === 0 && (
        <p className="mt-3 text-sm text-muted">{t("pos.suspended.none")}</p>
      )}
      {items && items.length > 0 && (
        <ul className="mt-3 divide-y divide-line">
          {items.map((d) => (
            <li key={d.id} data-ref={d.refNo} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-auto">
                <span className="font-semibold">{d.refNo}</span>{" "}
                <span className="text-muted">
                  {d.customerName} · {formatDisplayDateTime(new Date(d.updatedAt))}
                </span>
                {d.note && <span className="block text-muted">{d.note}</span>}
              </span>
              <span className="text-sm font-semibold tabular-nums">{formatTaka(d.total)}</span>
              {confirm?.id === d.id ? (
                <>
                  <span className="text-sm">{t("pos.suspended.confirm", { ref: d.refNo })}</span>
                  <button type="button" className={button} onClick={() => setConfirm(null)}>
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={deleting === d.id}
                    onClick={() => void remove(d)}
                    className="h-9 rounded-md bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {t("pos.suspended.delete")}
                    <span className="sr-only"> {d.refNo}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={button}
                    disabled={props.busy}
                    onClick={() => props.onOpen(d.id)}
                  >
                    {t("pos.suspended.resume")}
                    <span className="sr-only"> {d.refNo}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirm(d)}
                    className="h-9 rounded-md border border-red-700 px-3 text-sm font-semibold text-red-700 hover:bg-red-50"
                  >
                    {t("pos.suspended.delete")}
                    <span className="sr-only"> {d.refNo}</span>
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          onClick={() => ref.current?.close()}
          className="h-10 rounded-md border border-line px-4 text-sm font-semibold hover:bg-slate-50"
        >
          {t("common.close")}
        </button>
      </div>
    </dialog>
  );
}
