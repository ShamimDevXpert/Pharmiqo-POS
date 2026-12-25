"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import type { CartLot } from "@/lib/pos-cart";

type Lot = Omit<CartLot, "reason">;

/**
 * D91: choose the lot a cart line comes out of, with a reason. Only lots that can be sold today
 * at the register's location are offered; the sale checks again on locked stock.
 */
export function LotDialog(props: {
  productId: string;
  productName: string;
  unitName: string;
  /** Stock units the line asks for now, as a guide. */
  wanted: number;
  current: CartLot | null;
  onClose: () => void;
  onChoose: (lot: CartLot) => void;
}) {
  const uid = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const [lots, setLots] = useState<Lot[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [batchId, setBatchId] = useState(props.current?.batchId ?? "");
  const [reason, setReason] = useState(props.current?.reason ?? "");
  const [error, setError] = useState<{ lot?: string; reason?: string }>({});

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/v1/pos/products/${props.productId}/lots`, { signal: c.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        setLots(((await res.json()) as { items: Lot[] }).items);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [props.productId]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    const lot = lots?.find((l) => l.batchId === batchId);
    const next: typeof error = {};
    if (!lot) next.lot = t("pos.lot.pick");
    if (reason.trim().length < 3) next.reason = t("pos.lot.reasonRequired");
    setError(next);
    if (!lot || next.reason) return;
    props.onChoose({ ...lot, reason: reason.trim() });
  }

  return (
    <dialog
      ref={ref}
      id="pos-lot"
      aria-labelledby={`${uid}-title`}
      onClose={props.onClose}
      className="m-auto max-h-[94dvh] w-[min(34rem,96vw)] overflow-y-auto rounded-xl p-4 backdrop:bg-black/50 sm:p-5"
    >
      <form onSubmit={save} noValidate>
        <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
          {t("pos.lot.title", { name: props.productName })}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {t("pos.lot.hint", { quantity: String(props.wanted), unit: props.unitName })}
        </p>
        {failed && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {t("pos.lot.failed")}
          </p>
        )}
        {!lots && !failed && <p className="mt-3 text-sm text-muted">{t("pos.lot.loading")}</p>}
        {lots && lots.length === 0 && (
          <p className="mt-3 text-sm text-muted">{t("pos.lot.none")}</p>
        )}
        {lots && lots.length > 0 && (
          <fieldset className="mt-3" aria-describedby={error.lot ? `${uid}-lot-error` : undefined}>
            <legend className="text-sm font-semibold text-navy">{t("pos.lot.legend")}</legend>
            <ul className="mt-2 divide-y divide-line rounded-md border border-line" data-lots>
              {lots.map((l) => {
                const enough = l.available >= props.wanted;
                return (
                  <li key={l.batchId}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                      <input
                        type="radio"
                        name={`${uid}-lot`}
                        value={l.batchId}
                        checked={batchId === l.batchId}
                        onChange={() => {
                          setBatchId(l.batchId);
                          setError((e) => ({ ...e, lot: undefined }));
                        }}
                        className="size-4"
                      />
                      <span className="flex-1">
                        <span className="font-medium">
                          {l.lotNumber ?? t("sales.lot.noNumber")}
                        </span>
                        <span className="text-muted">
                          {" · "}
                          {l.expiryDate
                            ? t("sales.lot.expiry", { date: formatDisplayDate(l.expiryDate) })
                            : t("sales.lot.noExpiry")}
                        </span>
                      </span>
                      <span className={`tabular-nums ${enough ? "" : "font-semibold text-danger"}`}>
                        {t("pos.lot.available", {
                          quantity: String(l.available),
                          unit: props.unitName,
                        })}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {error.lot && (
              <p id={`${uid}-lot-error`} role="alert" className="mt-1 text-sm text-danger">
                {error.lot}
              </p>
            )}
          </fieldset>
        )}
        <label htmlFor={`${uid}-reason`} className="mt-3 block text-sm font-semibold text-navy">
          {t("pos.lot.reason")}
        </label>
        <textarea
          id={`${uid}-reason`}
          value={reason}
          maxLength={200}
          rows={2}
          onChange={(e) => {
            setReason(e.target.value);
            setError((x) => ({ ...x, reason: undefined }));
          }}
          aria-invalid={!!error.reason}
          aria-describedby={error.reason ? `${uid}-reason-error` : undefined}
          className="mt-1 w-full rounded-md border border-line px-3 py-2 text-sm"
        />
        {error.reason && (
          <p id={`${uid}-reason-error`} role="alert" className="mt-1 text-sm text-danger">
            {error.reason}
          </p>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => ref.current?.close()}
            className="h-10 rounded-md border border-line px-4 text-sm font-semibold text-navy hover:bg-slate-50"
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={!lots || lots.length === 0}
            className="h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("pos.lot.use")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
