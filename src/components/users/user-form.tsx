"use client";

import { Info } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { t, type MessageKey } from "@/lib/i18n";

export type UserFormOptions = {
  roles: { id: string; name: string }[];
  branches: { id: string; code: string; name: string }[];
  canGrantAllBranches: boolean;
};

export type UserFormValues = {
  prefix: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  isActive: boolean;
  loginEnabled: boolean;
  username: string;
  password: string;
  confirmPassword: string;
  roleId: string;
  allBranches: boolean;
  branchIds: string[];
  commissionPercent: string;
  maxDiscountPercent: string;
};

type Errors = Partial<Record<keyof UserFormValues | "form", string>>;

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";

/** Visible helper text next to a checkbox (the reference shows an info icon; we show the text). */
function Hint({ text }: { text: string }) {
  return (
    <span className="flex basis-full items-start gap-1 pl-7 text-xs text-muted">
      <Info aria-hidden className="mt-px size-3.5 shrink-0 text-blue-700" />
      {text}
    </span>
  );
}

export function UserForm(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  hasPassword?: boolean;
  isSelf?: boolean;
  options: UserFormOptions;
  initial: UserFormValues;
}) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState<UserFormValues>(props.initial);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof UserFormValues>(k: K, value: UserFormValues[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    // A field's error goes away as soon as the user changes that field.
    setErrors((prev) => {
      if (!prev[k]) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  };

  const fid = (k: string) => `${uid}-${k}`;
  const err = (k: keyof UserFormValues) =>
    errors[k] ? (
      <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
        {errors[k]}
      </p>
    ) : null;
  const aria = (k: keyof UserFormValues) => ({
    id: fid(k),
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `${fid(k)}-err` : undefined,
  });
  const label = (k: keyof UserFormValues, key: MessageKey, required = false) => (
    <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
      {t(key)}
      {required && <span aria-hidden> *</span>}
    </label>
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body = {
        ...v,
        branchIds: v.allBranches ? [] : v.branchIds,
        ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
      };
      const res = await fetch(
        props.mode === "create" ? "/api/v1/users" : `/api/v1/users/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const out = (await res.json()) as { id: string };
        router.push(`/users/${out.id}?saved=${props.mode === "create" ? "created" : "updated"}`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const next: Errors = {};
      const details = payload?.error?.details;
      const list = Array.isArray(details)
        ? (details as { path?: string; message?: string }[])
        : details && typeof details === "object"
          ? [{ path: (details as { path?: string }).path, message: payload?.error?.message }]
          : [];
      for (const d of list) {
        const key = (d.path ?? "").split(".")[0] as keyof UserFormValues;
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        payload?.error?.code === "STALE"
          ? t("users.stale")
          : list.length
            ? t("users.formErrors")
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
  const lockSelf = props.isSelf === true;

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
          {t("users.section.basic")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_1fr_1fr]">
          <div>
            {label("prefix", "users.field.prefix")}
            <input
              {...aria("prefix")}
              value={v.prefix}
              maxLength={16}
              placeholder={t("users.field.prefixHint")}
              onChange={(e) => set("prefix", e.target.value)}
              className={inputCls}
            />
            {err("prefix")}
          </div>
          <div>
            {label("firstName", "users.field.firstName", true)}
            <input
              {...aria("firstName")}
              value={v.firstName}
              maxLength={60}
              required
              autoComplete="off"
              onChange={(e) => set("firstName", e.target.value)}
              className={inputCls}
            />
            {err("firstName")}
          </div>
          <div>
            {label("lastName", "users.field.lastName")}
            <input
              {...aria("lastName")}
              value={v.lastName}
              maxLength={60}
              autoComplete="off"
              onChange={(e) => set("lastName", e.target.value)}
              className={inputCls}
            />
            {err("lastName")}
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            {label("email", "users.field.email", true)}
            <input
              {...aria("email")}
              type="email"
              value={v.email}
              maxLength={254}
              required
              autoComplete="off"
              onChange={(e) => set("email", e.target.value)}
              className={inputCls}
            />
            {err("email")}
          </div>
          <div>
            {label("mobile", "users.field.mobile")}
            <input
              {...aria("mobile")}
              type="tel"
              inputMode="tel"
              value={v.mobile}
              maxLength={20}
              placeholder={t("users.field.mobileHint")}
              onChange={(e) => set("mobile", e.target.value)}
              className={inputCls}
            />
            {err("mobile")}
          </div>
          <label className="flex flex-wrap items-center gap-x-2 gap-y-1 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={v.isActive}
              disabled={lockSelf}
              onChange={(e) => set("isActive", e.target.checked)}
              className="size-5 accent-brand-blue"
            />
            {t("users.field.isActive")}
            <Hint text={t("users.field.isActiveHint")} />
          </label>
        </div>
      </section>

      <section className={card} aria-labelledby={`${uid}-roles`}>
        <h2 id={`${uid}-roles`} className="text-lg font-semibold text-ink">
          {t("users.section.roles")}
        </h2>
        <label className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <input
            type="checkbox"
            checked={v.loginEnabled}
            disabled={lockSelf}
            onChange={(e) => set("loginEnabled", e.target.checked)}
            className="size-5 accent-brand-blue"
          />
          {t("users.field.allowLogin")}
          <Hint text={t("users.field.allowLoginHint")} />
        </label>
        {v.loginEnabled && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              {label("username", "users.field.username")}
              <input
                {...aria("username")}
                value={v.username}
                maxLength={32}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => set("username", e.target.value)}
                className={inputCls}
              />
              {err("username") ?? (
                <p className="mt-1 text-xs text-muted">{t("users.field.usernameHint")}</p>
              )}
            </div>
            <div>
              {label(
                "password",
                "users.field.password",
                props.mode === "create" || !props.hasPassword,
              )}
              <input
                {...aria("password")}
                type="password"
                value={v.password}
                maxLength={128}
                autoComplete="new-password"
                onChange={(e) => set("password", e.target.value)}
                className={inputCls}
              />
              {err("password") ??
                (props.mode === "edit" && props.hasPassword ? (
                  <p className="mt-1 text-xs text-muted">{t("users.field.passwordEditHint")}</p>
                ) : null)}
            </div>
            <div>
              {label(
                "confirmPassword",
                "users.field.confirmPassword",
                props.mode === "create" || !props.hasPassword,
              )}
              <input
                {...aria("confirmPassword")}
                type="password"
                value={v.confirmPassword}
                maxLength={128}
                autoComplete="new-password"
                onChange={(e) => set("confirmPassword", e.target.value)}
                className={inputCls}
              />
              {err("confirmPassword")}
            </div>
          </div>
        )}
        <div className="mt-4 max-w-md">
          {label("roleId", "users.field.role", true)}
          <select
            {...aria("roleId")}
            value={v.roleId}
            disabled={lockSelf}
            onChange={(e) => set("roleId", e.target.value)}
            className={inputCls}
          >
            <option value="">—</option>
            {props.options.roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {err("roleId")}
        </div>
        <fieldset
          className="mt-5"
          aria-describedby={errors.branchIds ? `${fid("branchIds")}-err` : undefined}
        >
          <legend className="text-base font-semibold text-ink">{t("users.field.locations")}</legend>
          <div id={fid("branchIds")} tabIndex={-1} className="mt-2 flex flex-col gap-2">
            {props.options.canGrantAllBranches && (
              <label className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <input
                  type="checkbox"
                  checked={v.allBranches}
                  disabled={lockSelf}
                  onChange={(e) => set("allBranches", e.target.checked)}
                  className="size-5 accent-brand-blue"
                />
                {t("users.field.allLocations")}
                <Hint text={t("users.field.allLocationsHint")} />
              </label>
            )}
            {props.options.branches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  disabled={v.allBranches || lockSelf}
                  checked={v.allBranches || v.branchIds.includes(b.id)}
                  onChange={(e) =>
                    set(
                      "branchIds",
                      e.target.checked
                        ? [...v.branchIds, b.id]
                        : v.branchIds.filter((x) => x !== b.id),
                    )
                  }
                  className="size-5 accent-brand-blue"
                />
                {b.name} ({b.code})
              </label>
            ))}
          </div>
          {err("branchIds")}
        </fieldset>
      </section>

      <section className={card} aria-labelledby={`${uid}-sales`}>
        <h2 id={`${uid}-sales`} className="text-lg font-semibold text-ink">
          {t("users.section.sales")}
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            {label("commissionPercent", "users.field.commission")}
            <input
              {...aria("commissionPercent")}
              inputMode="decimal"
              value={v.commissionPercent}
              maxLength={6}
              onChange={(e) => set("commissionPercent", e.target.value)}
              className={inputCls}
            />
            {err("commissionPercent") ?? (
              <p className="mt-1 text-xs text-muted">{t("users.field.commissionHint")}</p>
            )}
          </div>
          <div>
            {label("maxDiscountPercent", "users.field.maxDiscount")}
            <input
              {...aria("maxDiscountPercent")}
              inputMode="decimal"
              value={v.maxDiscountPercent}
              maxLength={6}
              onChange={(e) => set("maxDiscountPercent", e.target.value)}
              className={inputCls}
            />
            {err("maxDiscountPercent") ?? (
              <p className="mt-1 text-xs text-muted">{t("users.field.maxDiscountHint")}</p>
            )}
          </div>
        </div>
      </section>

      <div className="flex justify-center gap-3 pb-4">
        <button
          type="button"
          onClick={() => router.back()}
          className="h-11 rounded-md border border-line bg-white px-6 text-sm font-semibold"
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="h-11 rounded-md bg-blue-700 px-8 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {busy ? t("common.saving") : t("common.save")}
        </button>
      </div>
    </form>
  );
}
