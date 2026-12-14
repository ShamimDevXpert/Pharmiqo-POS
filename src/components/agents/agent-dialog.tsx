"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t, type MessageKey } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";

export type AgentFormValues = {
  prefix: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  address: string;
  commissionPercent: string;
};

const EMPTY: AgentFormValues = {
  prefix: "",
  firstName: "",
  lastName: "",
  email: "",
  mobile: "",
  address: "",
  commissionPercent: "",
};

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** S02 "Add sales commission agent" modal; also used for Edit. */
export function AgentDialog(props: {
  mode: "create" | "edit";
  id?: string;
  name?: string;
  expectedUpdatedAt?: string;
  initial?: AgentFormValues;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [v, setV] = useState<AgentFormValues>(props.initial ?? EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof AgentFormValues | "form", string>>>({});
  const [busy, setBusy] = useState(false);

  const fid = (k: string) => `${uid}-${k}`;
  const set = (k: keyof AgentFormValues, value: string) => {
    setV((p) => ({ ...p, [k]: value }));
    setErrors((p) => {
      if (!p[k]) return p;
      const n = { ...p };
      delete n[k];
      return n;
    });
  };
  const field = (
    k: keyof AgentFormValues,
    labelKey: MessageKey,
    opts: {
      required?: boolean;
      type?: string;
      placeholder?: string;
      max?: number;
      inputMode?: "tel" | "decimal" | "email";
    } = {},
  ) => (
    <div>
      <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
        {t(labelKey)}
        {opts.required && <span aria-hidden> *</span>}
      </label>
      <input
        id={fid(k)}
        type={opts.type ?? "text"}
        inputMode={opts.inputMode}
        value={v[k]}
        maxLength={opts.max}
        placeholder={opts.placeholder}
        autoComplete="off"
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={errors[k] ? `${fid(k)}-err` : undefined}
        onChange={(e) => set(k, e.target.value)}
        className={inputCls}
      />
      {errors[k] && (
        <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
          {errors[k]}
        </p>
      )}
    </div>
  );

  function open() {
    setV(props.initial ?? EMPTY);
    setErrors({});
    dialog.current?.showModal();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(
        props.mode === "create" ? "/api/v1/agents" : `/api/v1/agents/${props.id}`,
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
            ? `/agents?saved=created`
            : stayOnList(`/agents?saved=updated`, window.location),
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
      const next: Partial<Record<keyof AgentFormValues | "form", string>> = {};
      for (const d of list) {
        const key = (d.path ?? "").split(".")[0] as keyof AgentFormValues;
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        body?.error?.code === "STALE"
          ? t("agents.stale")
          : list.length
            ? t("users.formErrors")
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

  const title = props.mode === "create" ? t("agents.addTitle") : t("agents.editTitle");
  return (
    <>
      {props.mode === "create" ? (
        <button
          type="button"
          onClick={open}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
        >
          <Plus aria-hidden className="size-4" />
          {t("agents.add")}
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
        className="m-auto w-[min(48rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate>
          <div className="border-b border-line px-5 py-4">
            <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
              {title}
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
            <div className="grid gap-4 sm:grid-cols-[8rem_1fr_1fr]">
              {field("prefix", "agents.field.prefix", {
                placeholder: t("agents.field.prefixHint"),
                max: 16,
              })}
              {field("firstName", "agents.field.firstName", { required: true, max: 60 })}
              {field("lastName", "agents.field.lastName", { max: 60 })}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field("email", "agents.field.email", {
                type: "email",
                inputMode: "email",
                max: 254,
              })}
              {field("mobile", "agents.field.mobile", {
                type: "tel",
                inputMode: "tel",
                max: 20,
                placeholder: "01712345678",
              })}
            </div>
            <div>
              <label htmlFor={fid("address")} className="mb-1 block text-sm font-semibold text-ink">
                {t("agents.field.address")}
              </label>
              <textarea
                id={fid("address")}
                value={v.address}
                maxLength={500}
                rows={3}
                aria-invalid={errors.address ? true : undefined}
                aria-describedby={errors.address ? `${fid("address")}-err` : undefined}
                onChange={(e) => set("address", e.target.value)}
                className="w-full rounded-md border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger"
              />
              {errors.address && (
                <p id={`${fid("address")}-err`} className="mt-1 text-xs text-danger">
                  {errors.address}
                </p>
              )}
            </div>
            <div className="sm:w-1/2">
              {field("commissionPercent", "agents.field.commission", {
                inputMode: "decimal",
                max: 6,
              })}
            </div>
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
