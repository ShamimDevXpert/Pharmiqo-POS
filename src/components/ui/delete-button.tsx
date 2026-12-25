"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";

export function DeleteButton(props: {
  id: string;
  name: string;
  endpoint: string;
  confirmText: string;
  afterHref: string;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(props.endpoint, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? t("users.genericError"));
        return;
      }
      dialog.current?.close();
      // Deleted from a searched list: stay on that search.
      router.push(stayOnList(props.afterHref, window.location, { dropPage: true }));
      router.refresh();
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
        aria-label={`${t("common.delete")} ${props.name}`}
        className="h-8 rounded-md bg-danger px-2.5 text-xs font-semibold text-white hover:bg-red-800"
      >
        {t("common.delete")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`del-${props.id}`}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5">
          <h2 id={`del-${props.id}`} className="text-base font-semibold text-navy">
            {t("common.delete")}
          </h2>
          <p className="mt-2 text-sm text-muted">{props.confirmText}</p>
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
              onClick={() => void remove()}
              className="h-9 rounded-md bg-danger px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t("common.delete")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
