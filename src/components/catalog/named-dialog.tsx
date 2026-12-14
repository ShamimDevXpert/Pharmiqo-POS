"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";

export type NamedField = {
  key: string;
  label: string;
  required?: boolean;
  max: number;
  multiline?: boolean;
  hint?: string;
};

const inputCls =
  "w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** Add/edit dialog for simple catalog records (categories, brands): text fields only. */
export function NamedDialog(props: {
  mode: "create" | "edit";
  /** Collection endpoint, e.g. /api/v1/categories. */
  endpoint: string;
  /** List page to return to, e.g. /categories. */
  listHref: string;
  title: string;
  staleText: string;
  fields: NamedField[];
  id?: string;
  /** Shown in the Edit button's accessible name. */
  name?: string;
  expectedUpdatedAt?: string;
  initial?: Record<string, string>;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const empty = Object.fromEntries(props.fields.map((f) => [f.key, ""]));
  const [v, setV] = useState<Record<string, string>>(props.initial ?? empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fid = (k: string) => `${uid}-${k}`;

  const set = (k: string, value: string) => {
    setV((p) => ({ ...p, [k]: value }));
    setErrors((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      // The banner only summarises field errors; drop it with the last one.
      if (Object.keys(n).every((x) => x === "form")) delete n.form;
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
        props.mode === "create" ? props.endpoint : `${props.endpoint}/${props.id}`,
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
            ? `${props.listHref}?saved=created`
            : stayOnList(`${props.listHref}?saved=updated`, window.location),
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
      const next: Record<string, string> = {};
      for (const d of list) {
        const key = (d.path ?? "").split(".")[0] ?? "";
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        body?.error?.code === "STALE"
          ? props.staleText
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

  return (
    <>
      {props.mode === "create" ? (
        <button
          type="button"
          onClick={open}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
        >
          <Plus aria-hidden className="size-4" />
          {t("contacts.add")}
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          aria-label={`${t("common.edit")} ${props.name ?? ""}`}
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
              {props.title}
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
            {props.fields.map((f) => {
              const common = {
                id: fid(f.key),
                value: v[f.key] ?? "",
                maxLength: f.max,
                "aria-invalid": errors[f.key] ? (true as const) : undefined,
                "aria-describedby":
                  [errors[f.key] ? `${fid(f.key)}-err` : "", f.hint ? `${fid(f.key)}-hint` : ""]
                    .filter(Boolean)
                    .join(" ") || undefined,
              };
              return (
                <div key={f.key}>
                  <label htmlFor={fid(f.key)} className="mb-1 block text-sm font-semibold text-ink">
                    {f.label}
                    {f.required && <span aria-hidden> *</span>}
                  </label>
                  {f.multiline ? (
                    <textarea
                      {...common}
                      rows={3}
                      onChange={(e) => set(f.key, e.target.value)}
                      className={`${inputCls} py-2`}
                    />
                  ) : (
                    <input
                      {...common}
                      autoComplete="off"
                      onChange={(e) => set(f.key, e.target.value)}
                      className={`${inputCls} h-10`}
                    />
                  )}
                  {f.hint && (
                    <p id={`${fid(f.key)}-hint`} className="mt-1 text-xs text-muted">
                      {f.hint}
                    </p>
                  )}
                  {errors[f.key] && (
                    <p id={`${fid(f.key)}-err`} className="mt-1 text-xs text-danger">
                      {errors[f.key]}
                    </p>
                  )}
                </div>
              );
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
