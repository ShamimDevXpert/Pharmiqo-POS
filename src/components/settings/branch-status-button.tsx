"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";

/** Turns a location off (after a question) or on again. */
export function BranchStatusButton(props: {
  id: string;
  name: string;
  active: boolean;
  updatedAt: string;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const action = props.active ? t("settings.branches.turnOff") : t("settings.branches.turnOn");

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/settings/branches/${props.id}/status`, {
        method: "POST",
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
        aria-label={`${action} ${props.name}`}
        onClick={() => {
          setError(null);
          dialog.current?.showModal();
        }}
        className="h-8 rounded-md border border-line bg-white px-2.5 text-xs font-semibold hover:bg-slate-50"
      >
        {action}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-t`}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5">
          <h2 id={`${uid}-t`} className="text-base font-semibold text-navy">
            {action}: {props.name}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {t(props.active ? "settings.branches.offText" : "settings.branches.onText")}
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
              onClick={() => void save()}
              className="h-9 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {action}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
