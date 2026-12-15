"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";

type Values = { name: string; discountPercent: string };
type Errors = Partial<Record<keyof Values | "form", string>>;

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** D01 §3.3 add/edit customer group (name + discount %). */
export function GroupDialog(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  initial?: Values;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const empty: Values = { name: "", discountPercent: "" };
  const [v, setV] = useState<Values>(props.initial ?? empty);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fid = (k: string) => `${uid}-${k}`;

  const set = (k: keyof Values, value: string) => {
    setV((p) => ({ ...p, [k]: value }));
    setErrors((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });
  };

  function open() {
    setV(props.initial ?? empty);
    setErrors({});
    dialog.current?.showModal();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(
        props.mode === "create" ? "/api/v1/customer-groups" : `/api/v1/customer-groups/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...v,
            ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
          }),
        },
      );
      if (res.ok) {
        dialog.current?.close();
        // An edited row stays in view: the list keeps its search. A new row starts a fresh list.
        router.push(
          props.mode === "create"
            ? `/customer-groups?saved=created`
            : stayOnList(`/customer-groups?saved=updated`, window.location),
        );
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const list = Array.isArray(body?.error?.details)
        ? (body.error.details as { path?: string; message?: string }[])
        : [];
      const next: Errors = {};
      for (const d of list) {
        const key = (d.path ?? "").split(".")[0] as keyof Values;
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        body?.error?.code === "STALE"
          ? t("groups.stale")
          : list.length
            ? t("contacts.formErrors")
            : (body?.error?.message ?? t("users.genericError"));
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) document.getElementById(fid(first))?.focus();
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof Values, label: string, opts: { max: number; hint?: string }) => (
    <div>
      <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
        {label}
        {k === "name" && <span aria-hidden> *</span>}
      </label>
      <input
        id={fid(k)}
        value={v[k]}
        maxLength={opts.max}
        autoComplete="off"
        inputMode={k === "discountPercent" ? "decimal" : undefined}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={
          [errors[k] ? `${fid(k)}-err` : "", opts.hint ? `${fid(k)}-hint` : ""]
            .filter(Boolean)
            .join(" ") || undefined
        }
        onChange={(e) => set(k, e.target.value)}
        className={inputCls}
      />
      {opts.hint && (
        <p id={`${fid(k)}-hint`} className="mt-1 text-xs text-muted">
          {opts.hint}
        </p>
      )}
      {errors[k] && (
        <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
          {errors[k]}
        </p>
      )}
    </div>
  );

  return (
    <>
      {props.mode === "create" ? (
        <button
          type="button"
          onClick={open}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
        >
          <Plus aria-hidden className="size-4" />
          {t("groups.add")}
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          aria-label={`${t("common.edit")} ${props.initial?.name ?? ""}`}
          className="flex h-8 items-center gap-1 rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white hover:bg-blue-800"
        >
          <Pencil aria-hidden className="size-3.5" />
          {t("common.edit")}
        </button>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(32rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate>
          <div className="border-b border-line px-5 py-4">
            <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
              {props.mode === "create" ? t("groups.addTitle") : t("groups.editTitle")}
            </h2>
          </div>
          <div className="flex flex-col gap-4 px-5 py-4">
            {errors.form && (
              <p
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-danger"
              >
                {errors.form}
              </p>
            )}
            {field("name", t("groups.field.name"), { max: 60 })}
            {field("discountPercent", t("groups.field.discount"), {
              max: 6,
              hint: t("groups.field.discountHint"),
            })}
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <button
              type="submit"
              disabled={busy}
              className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {busy ? t("common.saving") : t("common.save")}
            </button>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-10 rounded-md border border-line bg-white px-5 text-sm"
            >
              {t("common.close")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
