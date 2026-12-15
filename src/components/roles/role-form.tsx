"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { t } from "@/lib/i18n";

export type PermissionGroup = { group: string; items: { key: string; label: string }[] };

export function RoleForm(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  catalog: PermissionGroup[];
  /** Permissions the editor holds; others are shown but cannot be ticked. */
  grantable: string[];
  initial: { name: string; permissions: string[] };
}) {
  const router = useRouter();
  const uid = useId();
  const [name, setName] = useState(props.initial.name);
  const [perms, setPerms] = useState<Set<string>>(new Set(props.initial.permissions));
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const grantable = new Set(props.grantable);

  function toggle(key: string, on: boolean) {
    setPerms((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNameError(null);
    setFormError(null);
    try {
      const res = await fetch(
        props.mode === "create" ? "/api/v1/roles" : `/api/v1/roles/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name,
            permissions: [...perms],
            ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
          }),
        },
      );
      if (res.ok) {
        router.push(`/roles?saved=${props.mode === "create" ? "created" : "updated"}`);
        router.refresh();
        return;
      }
      const body = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const details = body?.error?.details;
      const list = Array.isArray(details)
        ? (details as { path?: string; message?: string }[])
        : details
          ? [{ path: (details as { path?: string }).path, message: body?.error?.message }]
          : [];
      const nameMsg = list.find((d) => d.path === "name")?.message;
      if (nameMsg) {
        setNameError(nameMsg);
        document.getElementById(`${uid}-name`)?.focus();
      }
      setFormError(
        body?.error?.code === "STALE"
          ? t("roles.stale")
          : nameMsg
            ? t("users.formErrors")
            : (body?.error?.message ?? t("users.genericError")),
      );
    } catch {
      setFormError(t("users.genericError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {formError && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger"
        >
          {formError}
        </p>
      )}
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <label htmlFor={`${uid}-name`} className="mb-1 block text-sm font-semibold text-ink">
          {t("roles.field.name")}
          <span aria-hidden> *</span>
        </label>
        <input
          id={`${uid}-name`}
          value={name}
          maxLength={60}
          required
          autoComplete="off"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${uid}-name-err` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setNameError(null);
          }}
          className="h-10 w-full max-w-md rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger"
        />
        {nameError && (
          <p id={`${uid}-name-err`} className="mt-1 text-xs text-danger">
            {nameError}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-semibold text-ink">{t("roles.field.permissions")}</h2>
        <div className="mt-4 flex flex-col divide-y divide-line">
          {props.catalog.map((g) => {
            const selectable = g.items.filter((i) => grantable.has(i.key));
            const allOn = selectable.length > 0 && selectable.every((i) => perms.has(i.key));
            return (
              <fieldset key={g.group} className="grid gap-3 py-4 sm:grid-cols-[14rem_1fr]">
                <legend className="sr-only">{g.group}</legend>
                <div>
                  <p aria-hidden className="text-sm font-semibold text-ink">
                    {g.group}
                  </p>
                  {selectable.length > 1 && (
                    <label className="mt-1 flex items-center gap-2 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={allOn}
                        onChange={(e) => selectable.forEach((i) => toggle(i.key, e.target.checked))}
                        className="size-4 accent-brand-blue"
                      />
                      {t("roles.selectAll")} ({g.group})
                    </label>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {g.items.map((i) => (
                    <label key={i.key} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={perms.has(i.key)}
                        disabled={!grantable.has(i.key)}
                        onChange={(e) => toggle(i.key, e.target.checked)}
                        className="size-5 accent-brand-blue"
                      />
                      {i.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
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
