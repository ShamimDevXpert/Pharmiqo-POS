"use client";

import { useId, useState } from "react";
import { t } from "@/lib/i18n";

/** One input of a settings form. Everything here can be sent from a server page. */
export type FieldSpec = {
  /** Also the path the server reports an error under. */
  key: string;
  label: string;
  type?: "text" | "textarea" | "select" | "check";
  required?: boolean;
  max?: number;
  hint?: string;
  placeholder?: string;
  inputMode?: "text" | "tel" | "email" | "decimal" | "numeric" | "url";
  options?: { value: string; label: string }[];
  /** Shown (and sent) only while another field has this value. */
  when?: { key: string; is: string };
  /** Takes the whole row. */
  wide?: boolean;
};
export type FieldValues = Record<string, string | boolean>;
type Errors = Record<string, string>;

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** State, saving and server errors of a settings form. */
export function useFields(fields: FieldSpec[], initial: FieldValues) {
  const uid = useId();
  const [values, setValues] = useState<FieldValues>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const shown = fields.filter((f) => !f.when || values[f.when.key] === f.when.is);
  const fid = (key: string) => `${uid}-${key.replace(/\./g, "-")}`;

  const set = (key: string, value: string | boolean) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      // The banner only sums up the fields; it goes with the last of them.
      if (Object.keys(next).every((k) => k === "form")) delete next.form;
      return next;
    });
  };
  const reset = (to: FieldValues) => {
    setValues(to);
    setErrors({});
  };

  /** Sends what is shown; the saved record, or null when the server refused (errors are set). */
  async function save(
    url: string,
    method: "POST" | "PATCH",
    extra: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ): Promise<Record<string, unknown> | null> {
    setBusy(true);
    setErrors({});
    try {
      const body: Record<string, unknown> = { ...extra };
      for (const f of shown) {
        // "contact.c1" goes into { contact: { c1 } }.
        const [head = "", tail] = f.key.split(".");
        const value = values[f.key] ?? "";
        if (tail) body[head] = { ...(body[head] as object), [tail]: value };
        else body[head] = value;
      }
      const res = await fetch(url, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      if (res.ok) return (await res.json()) as Record<string, unknown>;
      const payload = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      const next: Errors = {};
      for (const d of list) if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
      const known = shown.find((f) => next[f.key]);
      next.form =
        payload?.error?.code === "STALE"
          ? t("settings.stale")
          : known
            ? t("contacts.formErrors")
            : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      if (known) document.getElementById(fid(known.key))?.focus();
      return null;
    } catch {
      setErrors({ form: t("users.genericError") });
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { values, errors, busy, shown, fid, set, reset, save };
}
type Form = ReturnType<typeof useFields>;

export function FormError({ form }: { form: Form }) {
  if (!form.errors.form) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-danger"
    >
      {form.errors.form}
    </p>
  );
}

/** The inputs, two to a row from tablet width. */
export function Fields({ form, only }: { form: Form; only?: string[] }) {
  const list = only ? form.shown.filter((f) => only.includes(f.key)) : form.shown;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {list.map((f) => {
        const id = form.fid(f.key);
        const error = form.errors[f.key];
        const aria = {
          id,
          "aria-invalid": error ? (true as const) : undefined,
          "aria-describedby":
            [error ? `${id}-err` : "", f.hint ? `${id}-hint` : ""].filter(Boolean).join(" ") ||
            undefined,
        };
        const value = form.values[f.key];
        const notes = (
          <>
            {f.hint && (
              <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
                {f.hint}
              </p>
            )}
            {error && (
              <p id={`${id}-err`} className="mt-1 text-xs text-danger">
                {error}
              </p>
            )}
          </>
        );
        if (f.type === "check") {
          return (
            <div key={f.key} className={`min-w-0 ${f.wide ? "sm:col-span-2" : ""}`}>
              <label className="flex min-h-10 items-center gap-2.5 text-sm font-medium">
                <input
                  {...aria}
                  type="checkbox"
                  checked={value === true}
                  onChange={(e) => form.set(f.key, e.target.checked)}
                  className="size-4 shrink-0 accent-blue-700"
                />
                {f.label}
              </label>
              {notes}
            </div>
          );
        }
        const text = typeof value === "string" ? value : "";
        return (
          <div key={f.key} className={`min-w-0 ${f.wide ? "sm:col-span-2" : ""}`}>
            <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
              {f.label}
              {f.required && <span aria-hidden> *</span>}
            </label>
            {f.type === "select" ? (
              <select
                {...aria}
                value={text}
                onChange={(e) => form.set(f.key, e.target.value)}
                className={inputCls}
              >
                {f.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === "textarea" ? (
              <textarea
                {...aria}
                rows={2}
                value={text}
                maxLength={f.max}
                onChange={(e) => form.set(f.key, e.target.value)}
                className={`${inputCls} h-auto py-2`}
              />
            ) : (
              <input
                {...aria}
                value={text}
                maxLength={f.max}
                inputMode={f.inputMode}
                placeholder={f.placeholder}
                autoComplete="off"
                onChange={(e) => form.set(f.key, e.target.value)}
                className={inputCls}
              />
            )}
            {notes}
          </div>
        );
      })}
    </div>
  );
}
