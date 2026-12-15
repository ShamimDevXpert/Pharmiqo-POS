"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { t } from "@/lib/i18n";

/** D37: reverse an untouched opening stock line, after a confirmation. */
export function ReverseOpeningButton(props: { batchId: string; label: string; afterHref: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = `rev-${props.batchId}`;

  async function reverse() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/stock/batches/${props.batchId}/reverse`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? t("users.genericError"));
        return;
      }
      dialog.current?.close();
      router.replace(props.afterHref, { scroll: false });
      router.refresh();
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
          setError(null);
          dialog.current?.showModal();
        }}
        aria-label={t("stock.reverseOf", { label: props.label })}
        className="h-8 rounded-md border border-danger px-2.5 text-xs font-semibold text-danger hover:bg-red-50"
      >
        {t("stock.reverse")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5 text-left">
          <h2 id={titleId} className="text-base font-semibold text-navy">
            {t("stock.reverseTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {t("stock.reverseConfirm", { label: props.label })}
          </p>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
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
              type="button"
              disabled={busy}
              onClick={() => void reverse()}
              className="h-9 rounded-md bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t("stock.reverse")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
