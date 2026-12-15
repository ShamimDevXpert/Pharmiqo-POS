"use client";

import { PackageCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { t } from "@/lib/i18n";

/** Receive an Ordered purchase as saved, after a confirmation: this step cannot be undone. */
export function ReceiveButton(props: { id: string; reference: string; updatedAt: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = `rcv-${props.id}`;

  async function receive() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/purchases/${props.id}/receive`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: props.updatedAt }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? t("users.genericError"));
        return;
      }
      dialog.current?.close();
      router.replace(`/purchases/${props.id}?saved=received`);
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
        className="flex h-10 items-center gap-1.5 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800"
      >
        <PackageCheck aria-hidden className="size-4" />
        {t("purchases.receive")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[min(28rem,92vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <div className="p-5 text-left">
          <h2 id={titleId} className="text-base font-semibold text-navy">
            {t("purchases.receiveTitle")}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {t("purchases.receiveConfirm", { reference: props.reference })}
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
              onClick={() => void receive()}
              className="h-9 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t("purchases.receive")}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
