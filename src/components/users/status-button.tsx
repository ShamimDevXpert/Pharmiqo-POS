"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { t } from "@/lib/i18n";

/**
 * Disable / Enable (staff) or Deactivate / Activate (contacts), with an in-page confirmation
 * dialog before turning a record off.
 */
export function StatusButton(props: {
  id: string;
  name: string;
  active: boolean;
  updatedAt: string;
  /** Defaults to the staff endpoint. */
  endpoint?: string;
  offLabel?: string;
  onLabel?: string;
  confirmText?: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(props.endpoint ?? `/api/v1/users/${props.id}/status`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ active: !props.active, expectedUpdatedAt: props.updatedAt }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? t("users.genericError"));
        return;
      }
      dialog.current?.close();
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const label = props.active
    ? (props.offLabel ?? t("users.disable"))
    : (props.onLabel ?? t("users.enable"));
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => (props.active ? dialog.current?.showModal() : void send())}
        className={`h-8 rounded-md px-2.5 text-xs font-semibold text-white disabled:opacity-60 ${
          props.active ? "bg-danger hover:bg-red-800" : "bg-success hover:bg-emerald-800"
        }`}
        aria-label={`${label} ${props.name}`}
      >
        {label}
      </button>
      {error && !props.active && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`dis-${props.id}`}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5">
          <h2 id={`dis-${props.id}`} className="text-base font-semibold text-navy">
            {label}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {props.confirmText ?? t("users.disableConfirm", { name: props.name })}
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
              onClick={() => void send()}
              className="h-9 rounded-md bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {label}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
