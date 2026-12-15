"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";

export type UnitFormValues = {
  name: string;
  shortName: string;
  allowDecimal: boolean;
  isMultiple: boolean;
  baseMultiplier: string;
  baseUnitId: string;
};
type Key = "name" | "shortName" | "baseMultiplier" | "baseUnitId";
type Errors = Partial<Record<Key | "form", string>>;

const EMPTY: UnitFormValues = {
  name: "",
  shortName: "",
  allowDecimal: false,
  isMultiple: false,
  baseMultiplier: "",
  baseUnitId: "",
};
const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";

/** D01 §4.1 add/edit unit, with "Add as multiple of other unit". */
export function UnitDialog(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  initial?: UnitFormValues;
  /** Plain units that may be chosen as base (never the unit itself). */
  baseOptions: { id: string; name: string; shortName: string }[];
  /** Other units are based on this one, so it cannot become a multiple. */
  lockMultiple?: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [v, setV] = useState<UnitFormValues>(props.initial ?? EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const fid = (k: string) => `${uid}-${k}`;
  const options = props.baseOptions.filter((o) => o.id !== props.id);

  const set = <K extends keyof UnitFormValues>(k: K, value: UnitFormValues[K]) => {
    setV((p) => ({ ...p, [k]: value }));
    setErrors((p) => {
      if (!p[k as Key]) return p;
      const n = { ...p };
      delete n[k as Key];
      return n;
    });
  };

  function open() {
    setV(props.initial ?? EMPTY);
    setErrors({});
    dialog.current?.showModal();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // The tick box is only in this form, so "ticked but left empty" has to be caught here;
    // otherwise the unit would be saved as a plain unit without telling the user.
    if (v.isMultiple && (!v.baseMultiplier.trim() || !v.baseUnitId)) {
      const next: Errors = { form: t("contacts.formErrors") };
      if (!v.baseMultiplier.trim()) next.baseMultiplier = t("units.field.multiplierRequired");
      if (!v.baseUnitId) next.baseUnitId = t("units.field.baseRequired");
      setErrors(next);
      document.getElementById(fid(next.baseMultiplier ? "baseMultiplier" : "baseUnitId"))?.focus();
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(
        props.mode === "create" ? "/api/v1/units" : `/api/v1/units/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            name: v.name,
            shortName: v.shortName,
            allowDecimal: v.allowDecimal,
            baseMultiplier: v.isMultiple ? v.baseMultiplier : "",
            baseUnitId: v.isMultiple ? v.baseUnitId : "",
            ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
          }),
        },
      );
      if (res.ok) {
        dialog.current?.close();
        // An edited row stays in view: the list keeps its search. A new row starts a fresh list.
        router.push(
          props.mode === "create"
            ? `/units?saved=created`
            : stayOnList(`/units?saved=updated`, window.location),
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
        const key = (d.path ?? "").split(".")[0] as Key;
        if (key && !next[key]) next[key] = d.message ?? "";
      }
      next.form =
        body?.error?.code === "STALE"
          ? t("units.stale")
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

  const err = (k: Key) =>
    errors[k] ? (
      <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
        {errors[k]}
      </p>
    ) : null;
  const aria = (k: Key) => ({
    id: fid(k),
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": errors[k] ? `${fid(k)}-err` : undefined,
  });
  const label = (k: string, text: string, required = false) => (
    <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
      {text}
      {required && <span aria-hidden> *</span>}
    </label>
  );
  const baseShort = options.find((o) => o.id === v.baseUnitId)?.shortName;

  return (
    <>
      {props.mode === "create" ? (
        <button
          type="button"
          onClick={open}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
        >
          <Plus aria-hidden className="size-4" />
          {t("units.add")}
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
        className="m-auto w-[min(34rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate>
          <div className="border-b border-line px-5 py-4">
            <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
              {props.mode === "create" ? t("units.addTitle") : t("units.editTitle")}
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
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                {label("name", t("units.field.name"), true)}
                <input
                  {...aria("name")}
                  value={v.name}
                  maxLength={60}
                  autoComplete="off"
                  onChange={(e) => set("name", e.target.value)}
                  className={inputCls}
                />
                {err("name")}
              </div>
              <div>
                {label("shortName", t("units.field.shortName"), true)}
                <input
                  {...aria("shortName")}
                  value={v.shortName}
                  maxLength={16}
                  autoComplete="off"
                  onChange={(e) => set("shortName", e.target.value)}
                  className={inputCls}
                />
                {err("shortName")}
              </div>
            </div>
            <div className="sm:w-1/2">
              {label("allowDecimal", t("units.field.allowDecimal"), true)}
              <select
                id={fid("allowDecimal")}
                value={v.allowDecimal ? "yes" : "no"}
                aria-describedby={`${fid("allowDecimal")}-hint`}
                onChange={(e) => set("allowDecimal", e.target.value === "yes")}
                className={inputCls}
              >
                <option value="no">{t("common.no")}</option>
                <option value="yes">{t("common.yes")}</option>
              </select>
              <p id={`${fid("allowDecimal")}-hint`} className="mt-1 text-xs text-muted">
                {t("units.field.allowDecimalHint")}
              </p>
            </div>
            {!props.lockMultiple && (
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  checked={v.isMultiple}
                  onChange={(e) => set("isMultiple", e.target.checked)}
                  className="size-4 accent-blue-700"
                />
                {t("units.field.isMultiple")}
              </label>
            )}
            {v.isMultiple && !props.lockMultiple && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  {label("baseMultiplier", t("units.field.multiplier"), true)}
                  <input
                    {...aria("baseMultiplier")}
                    value={v.baseMultiplier}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="off"
                    onChange={(e) => set("baseMultiplier", e.target.value)}
                    className={inputCls}
                  />
                  {err("baseMultiplier")}
                </div>
                <div>
                  {label("baseUnitId", t("units.field.baseUnit"), true)}
                  <select
                    {...aria("baseUnitId")}
                    value={v.baseUnitId}
                    onChange={(e) => set("baseUnitId", e.target.value)}
                    className={inputCls}
                  >
                    <option value="">{t("units.field.choose")}</option>
                    {options.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} ({o.shortName})
                      </option>
                    ))}
                  </select>
                  {err("baseUnitId")}
                </div>
                {v.name && v.baseMultiplier && baseShort && (
                  <p className="text-sm text-muted sm:col-span-2">
                    {t("units.equation", { name: v.name, n: v.baseMultiplier, base: baseShort })}
                  </p>
                )}
              </div>
            )}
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
