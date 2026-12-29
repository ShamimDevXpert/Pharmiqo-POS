"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { ExtraInputs } from "@/components/settings/extra-inputs";
import type { CustomFields, NamedField } from "@/lib/custom-fields";
import { t, type MessageKey } from "@/lib/i18n";

export type ContactFormValues = {
  type: "supplier" | "customer" | "both";
  kind: "individual" | "business";
  code: string;
  prefix: string;
  firstName: string;
  middleName: string;
  lastName: string;
  businessName: string;
  mobile: string;
  alternateNumber: string;
  email: string;
  taxNumber: string;
  address: string;
  payTermValue: string;
  payTermUnit: "" | "days" | "months";
  creditLimit: string;
  customerGroupId: string;
};

type Key = keyof ContactFormValues;
type Errors = Partial<Record<Key | "form", string>>;

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";

/**
 * D01 §3.1 add/edit contact. No reference screenshot of this form exists; fields follow the manual,
 * the V01 list columns and the import template. Balance fields are deliberately absent (D26).
 */
export function ContactForm(props: {
  mode: "create" | "edit";
  /** List the user came from; used for the redirect after saving. */
  side: "supplier" | "customer";
  id?: string;
  expectedUpdatedAt?: string;
  /** Types this user may choose (depends on suppliers.manage / customers.manage). */
  allowedTypes: ContactFormValues["type"][];
  groups: { id: string; name: string }[];
  /** The business's own fields and what this contact has in them. */
  extra: NamedField[];
  customFields?: CustomFields;
  initial: ContactFormValues;
}) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState<ContactFormValues>(props.initial);
  const [custom, setCustom] = useState<CustomFields>(props.customFields ?? {});
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const isCustomer = v.type !== "supplier";
  const base = props.side === "supplier" ? "/suppliers" : "/customers";

  const set = <K extends Key>(k: K, value: ContactFormValues[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    setErrors((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };
  const fid = (k: string) => `${uid}-${k}`;
  const err = (k: Key) =>
    errors[k] ? (
      <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
        {errors[k]}
      </p>
    ) : null;
  const aria = (k: Key, hint = false) => {
    const ids = [errors[k] ? `${fid(k)}-err` : "", hint ? `${fid(k)}-hint` : ""]
      .filter(Boolean)
      .join(" ");
    return {
      id: fid(k),
      "aria-invalid": errors[k] ? true : undefined,
      "aria-describedby": ids || undefined,
    };
  };
  const label = (k: Key, key: MessageKey, required = false) => (
    <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
      {t(key)}
      {required && <span aria-hidden> *</span>}
    </label>
  );
  const text = (
    k: Key,
    key: MessageKey,
    opts: {
      required?: boolean;
      max: number;
      type?: string;
      inputMode?: "tel" | "decimal" | "email" | "numeric";
      hint?: MessageKey;
    },
  ) => (
    <div>
      {label(k, key, opts.required)}
      <input
        {...aria(k, Boolean(opts.hint))}
        type={opts.type ?? "text"}
        inputMode={opts.inputMode}
        value={v[k]}
        maxLength={opts.max}
        autoComplete="off"
        onChange={(e) => set(k, e.target.value as ContactFormValues[typeof k])}
        className={inputCls}
      />
      {opts.hint && (
        <p id={`${fid(k)}-hint`} className="mt-1 text-xs text-muted">
          {t(opts.hint)}
        </p>
      )}
      {err(k)}
    </div>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body = {
        ...v,
        // Customer-only fields are not sent for a supplier (the server would reject them).
        creditLimit: isCustomer ? v.creditLimit : "",
        customerGroupId: isCustomer ? v.customerGroupId : "",
        customFields: custom,
        ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
      };
      const res = await fetch(
        props.mode === "create" ? "/api/v1/contacts" : `/api/v1/contacts/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const out = (await res.json()) as { id: string; type: ContactFormValues["type"] };
        // Stay in the list the user came from unless the contact left it.
        const side =
          out.type === "both" ? props.side : out.type === "supplier" ? "supplier" : "customer";
        const dest = side === "supplier" ? "/suppliers" : "/customers";
        router.push(`${dest}/${out.id}?saved=${props.mode === "create" ? "created" : "updated"}`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const next: Errors = {};
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      for (const d of list) {
        const key = (d.path ?? "").split(".")[0] as Key;
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        payload?.error?.code === "STALE"
          ? t("contacts.stale")
          : list.length
            ? t("contacts.formErrors")
            : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) document.getElementById(fid(first))?.focus();
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6";
  const typeLabel: Record<ContactFormValues["type"], MessageKey> = {
    supplier: "contacts.type.supplier",
    customer: "contacts.type.customer",
    both: "contacts.type.both",
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {errors.form && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {errors.form}
        </p>
      )}

      <section className={card} aria-labelledby={`${uid}-basic`}>
        <h2 id={`${uid}-basic`} className="sr-only">
          {t("contacts.section.basic")}
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            {label("type", "contacts.field.type", true)}
            <select
              {...aria("type")}
              value={v.type}
              onChange={(e) => set("type", e.target.value as ContactFormValues["type"])}
              className={inputCls}
            >
              {props.allowedTypes.map((ty) => (
                <option key={ty} value={ty}>
                  {t(typeLabel[ty])}
                </option>
              ))}
            </select>
            {err("type")}
          </div>
          <fieldset>
            <legend className="mb-1 block text-sm font-semibold text-ink">
              {t("contacts.field.kind")}
            </legend>
            <div className="flex h-10 items-center gap-5">
              {(["individual", "business"] as const).map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`${uid}-kind`}
                    value={k}
                    checked={v.kind === k}
                    onChange={() => set("kind", k)}
                    className="size-4 accent-blue-700"
                  />
                  {t(k === "individual" ? "contacts.kind.individual" : "contacts.kind.business")}
                </label>
              ))}
            </div>
          </fieldset>
          {text("code", "contacts.field.code", { max: 30, hint: "contacts.field.codeHint" })}
        </div>

        {v.kind === "business" && (
          <div className="mt-4 grid gap-4">
            {text("businessName", "contacts.field.businessName", { required: true, max: 120 })}
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {text("prefix", "contacts.field.prefix", { max: 16 })}
          {text("firstName", "contacts.field.firstName", {
            required: v.kind === "individual",
            max: 60,
          })}
          {text("middleName", "contacts.field.middleName", { max: 60 })}
          {text("lastName", "contacts.field.lastName", { max: 60 })}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("mobile", "contacts.field.mobile", {
            required: true,
            max: 20,
            type: "tel",
            inputMode: "tel",
          })}
          {text("alternateNumber", "contacts.field.alternateNumber", {
            max: 20,
            type: "tel",
            inputMode: "tel",
          })}
          {text("email", "contacts.field.email", { max: 254, type: "email", inputMode: "email" })}
        </div>
      </section>

      <section className={card} aria-labelledby={`${uid}-more`}>
        <h2 id={`${uid}-more`} className="mb-4 text-base font-semibold text-navy">
          {t("contacts.section.more")}
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("taxNumber", "contacts.field.taxNumber", { max: 40 })}
          <div>
            {label("payTermValue", "contacts.field.payTerm")}
            <div className="flex gap-2">
              <input
                {...aria("payTermValue", true)}
                inputMode="numeric"
                value={v.payTermValue}
                maxLength={4}
                autoComplete="off"
                onChange={(e) => set("payTermValue", e.target.value)}
                className={`${inputCls} max-w-24`}
              />
              <label htmlFor={fid("payTermUnit")} className="sr-only">
                {t("contacts.field.payTermUnit")}
              </label>
              <select
                {...aria("payTermUnit")}
                value={v.payTermUnit}
                onChange={(e) =>
                  set("payTermUnit", e.target.value as ContactFormValues["payTermUnit"])
                }
                className={`${inputCls} min-w-0 flex-1`}
              >
                <option value="">{t("contacts.unit.choose")}</option>
                <option value="days">{t("contacts.unit.days")}</option>
                <option value="months">{t("contacts.unit.months")}</option>
              </select>
            </div>
            <p id={`${fid("payTermValue")}-hint`} className="mt-1 text-xs text-muted">
              {t("contacts.field.payTermHint")}
            </p>
            {err("payTermValue")}
            {err("payTermUnit")}
          </div>
          {isCustomer &&
            text("creditLimit", "contacts.field.creditLimit", {
              max: 20,
              inputMode: "decimal",
              hint: "contacts.field.creditLimitHint",
            })}
          {isCustomer && (
            <div>
              {label("customerGroupId", "contacts.field.group")}
              <select
                {...aria("customerGroupId")}
                value={v.customerGroupId}
                onChange={(e) => set("customerGroupId", e.target.value)}
                className={inputCls}
              >
                <option value="">{t("contacts.group.none")}</option>
                {props.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              {err("customerGroupId")}
            </div>
          )}
        </div>
        <div className="mt-4">
          {label("address", "contacts.field.address")}
          <textarea
            {...aria("address")}
            value={v.address}
            maxLength={500}
            rows={2}
            onChange={(e) => set("address", e.target.value)}
            className={`${inputCls} h-auto py-2`}
          />
          {err("address")}
        </div>
      </section>

      {props.extra.length > 0 && (
        <section className={card} aria-labelledby={`${uid}-extra`}>
          <h2 id={`${uid}-extra`} className="mb-4 text-base font-semibold text-navy">
            {t("settings.fields.section")}
          </h2>
          <ExtraInputs
            fields={props.extra}
            values={custom}
            onChange={(k, value) => setCustom((prev) => ({ ...prev, [k]: value }))}
            idOf={(path) => fid(path.replace(".", "-"))}
            errorOf={() => undefined}
            inputClass={inputCls}
          />
        </section>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => router.push(props.id ? `${base}/${props.id}` : base)}
          className="h-10 rounded-md border border-line bg-white px-4 text-sm"
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {busy ? t("common.saving") : t("common.save")}
        </button>
      </div>
    </form>
  );
}
