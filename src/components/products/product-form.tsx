"use client";

import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { BARCODE_TYPE_LABELS, BARCODE_TYPES, type BarcodeType } from "@/lib/barcode";
import { ExtraInputs } from "@/components/settings/extra-inputs";
import type { CustomFields, NamedField } from "@/lib/custom-fields";
import { t, type MessageKey } from "@/lib/i18n";
import { parseTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import { marginBp } from "@/lib/products";
import { MAX_BARCODES, MAX_PACKS } from "@/lib/validation/products";

export type ProductFormValues = {
  name: string;
  genericName: string;
  strength: string;
  sku: string;
  barcodeType: BarcodeType;
  unitId: string;
  categoryId: string;
  brandId: string;
  alertQuantity: string;
  purchasePrice: string;
  sellingPrice: string;
  rackLocation: string;
  description: string;
  packs: { unitId: string; quantity: string }[];
  barcodes: string[];
};

type UnitOption = {
  id: string;
  name: string;
  shortName: string;
  baseUnitId: string | null;
  baseMultiplier: number | null;
};
type TextKey = Exclude<keyof ProductFormValues, "packs" | "barcodes" | "barcodeType">;
/** Field error keys are API paths: "name", "packs.0.quantity", "barcodes.2", or "form". */
type Errors = Record<string, string>;

const inputCls =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger disabled:bg-slate-100";

function tryTaka(v: string): number | null {
  try {
    return v.trim() ? parseTaka(v) : null;
  } catch {
    return null;
  }
}

/**
 * D01 §4.3 / V01 0:27 add and edit product. The reference shows only the top of this form; the
 * unit, pack and price blocks are Pharmiqo's own layout (D30–D33).
 */
export function ProductForm(props: {
  mode: "create" | "edit";
  id?: string;
  expectedUpdatedAt?: string;
  units: UnitOption[];
  categories: { id: string; name: string }[];
  brands: { id: string; name: string }[];
  /** The business's own fields and what this product has in them. */
  extra: NamedField[];
  customFields?: CustomFields;
  initial: ProductFormValues;
}) {
  const router = useRouter();
  const uid = useId();
  const [v, setV] = useState<ProductFormValues>(props.initial);
  const [custom, setCustom] = useState<CustomFields>(props.customFields ?? {});
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const fid = (k: string) => `${uid}-${k.replace(/\./g, "-")}`;
  const clear = (...keys: string[]) =>
    setErrors((prev) => {
      if (!keys.some((k) => prev[k])) return prev;
      const next = { ...prev };
      for (const k of keys) delete next[k];
      // The banner only summarises field errors; drop it with the last one.
      if (Object.keys(next).every((x) => x === "form")) delete next.form;
      return next;
    });
  const set = <K extends keyof ProductFormValues>(k: K, value: ProductFormValues[K]) => {
    setV((prev) => ({ ...prev, [k]: value }));
    clear(k);
  };
  const err = (k: string) =>
    errors[k] ? (
      <p id={`${fid(k)}-err`} className="mt-1 text-xs text-danger">
        {errors[k]}
      </p>
    ) : null;
  const aria = (k: string, hint = false) => {
    const ids = [errors[k] ? `${fid(k)}-err` : "", hint ? `${fid(k)}-hint` : ""]
      .filter(Boolean)
      .join(" ");
    return {
      id: fid(k),
      "aria-invalid": errors[k] ? (true as const) : undefined,
      "aria-describedby": ids || undefined,
    };
  };
  const label = (k: string, key: MessageKey, required = false) => (
    <label htmlFor={fid(k)} className="mb-1 block text-sm font-semibold text-ink">
      {t(key)}
      {required && <span aria-hidden> *</span>}
    </label>
  );
  const hintOf = (k: string, key: MessageKey) => (
    <p id={`${fid(k)}-hint`} className="mt-1 text-xs text-muted">
      {t(key)}
    </p>
  );
  const text = (
    k: TextKey,
    key: MessageKey,
    opts: { required?: boolean; max: number; inputMode?: "decimal" | "numeric"; hint?: MessageKey },
  ) => (
    <div>
      {label(k, key, opts.required)}
      <input
        {...aria(k, Boolean(opts.hint))}
        inputMode={opts.inputMode}
        value={v[k]}
        maxLength={opts.max}
        autoComplete="off"
        onChange={(e) => set(k, e.target.value)}
        className={inputCls}
      />
      {opts.hint && hintOf(k, opts.hint)}
      {err(k)}
    </div>
  );
  const select = (
    k: "categoryId" | "brandId",
    key: MessageKey,
    options: { id: string; name: string }[],
  ) => (
    <div>
      {label(k, key)}
      <select
        {...aria(k)}
        value={v[k]}
        onChange={(e) => set(k, e.target.value)}
        className={inputCls}
      >
        <option value="">{t("products.none")}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {err(k)}
    </div>
  );

  // Stock units are plain units; the current one stays listed even if it was re-based later.
  const stockUnits = props.units.filter((u) => !u.baseUnitId || u.id === v.unitId);
  const stockUnit = props.units.find((u) => u.id === v.unitId);
  const packUnits = props.units.filter((u) => u.id !== v.unitId);

  const setPack = (i: number, patch: Partial<{ unitId: string; quantity: string }>) => {
    setV((prev) => ({
      ...prev,
      packs: prev.packs.map((p, j) => (j === i ? { ...p, ...patch } : p)),
    }));
    clear(`packs.${i}.unitId`, `packs.${i}.quantity`, "packs");
  };
  const choosePackUnit = (i: number, unitId: string) => {
    const u = props.units.find((x) => x.id === unitId);
    const current = v.packs[i]?.quantity ?? "";
    // Suggest the unit's own multiple when it is defined on this stock unit.
    const suggested =
      !current && u?.baseUnitId === v.unitId && u.baseMultiplier ? String(u.baseMultiplier) : null;
    setPack(i, { unitId, ...(suggested ? { quantity: suggested } : {}) });
  };
  /** Removing a row shifts the indexes, so row errors would point at the wrong rows. */
  const dropRowErrors = (prefix: string) =>
    setErrors((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !k.startsWith(prefix))),
    );

  const purchase = tryTaka(v.purchasePrice);
  const selling = tryTaka(v.sellingPrice);
  const margin = selling !== null && selling > 0 ? marginBp(purchase, selling) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      const body = {
        ...v,
        // Rows left completely empty are not sent.
        packs: v.packs.filter((p) => p.unitId || p.quantity.trim()),
        barcodes: v.barcodes.map((c) => c.trim()).filter(Boolean),
        customFields: custom,
        ...(props.mode === "edit" ? { expectedUpdatedAt: props.expectedUpdatedAt } : {}),
      };
      const res = await fetch(
        props.mode === "create" ? "/api/v1/products" : `/api/v1/products/${props.id}`,
        {
          method: props.mode === "create" ? "POST" : "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const out = (await res.json()) as { id: string };
        router.push(`/products/${out.id}?saved=${props.mode === "create" ? "created" : "updated"}`);
        router.refresh();
        return;
      }
      const payload = (await res.json().catch(() => null)) as {
        error?: { code?: string; message?: string; details?: unknown };
      } | null;
      const list = Array.isArray(payload?.error?.details)
        ? (payload.error.details as { path?: string; message?: string }[])
        : [];
      // Empty rows were dropped before sending, so show the same rows the server judged.
      setV((prev) => ({ ...prev, packs: body.packs, barcodes: body.barcodes }));
      const next: Errors = {};
      for (const d of list) {
        if (d.path && !next[d.path]) next[d.path] = d.message ?? "";
      }
      next.form =
        payload?.error?.code === "STALE"
          ? t("products.stale")
          : list.length
            ? t("contacts.formErrors")
            : (payload?.error?.message ?? t("users.genericError"));
      setErrors(next);
      const first = Object.keys(next).find((k) => k !== "form");
      if (first) {
        // Wait for the re-render so a row's inputs exist before focusing.
        requestAnimationFrame(() => document.getElementById(fid(first))?.focus());
      }
    } catch {
      setErrors({ form: t("users.genericError") });
    } finally {
      setBusy(false);
    }
  }

  const card = "rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6";
  const h2 = "mb-4 text-base font-semibold text-navy";
  const addBtn =
    "mt-3 flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm font-semibold text-blue-700 hover:bg-slate-50";
  const removeBtn =
    "flex size-10 shrink-0 items-center justify-center rounded-md border border-line bg-white text-danger hover:bg-red-50";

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
        <h2 id={`${uid}-basic`} className={h2}>
          {t("products.section.basic")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("name", "products.field.name", { required: true, max: 150 })}
          {text("genericName", "products.field.genericName", { max: 150 })}
          {text("strength", "products.field.strength", {
            max: 60,
            hint: "products.field.strengthHint",
          })}
          {text("sku", "products.field.sku", { max: 40, hint: "products.field.skuHint" })}
          <div>
            {label("barcodeType", "products.field.barcodeType")}
            <select
              {...aria("barcodeType")}
              value={v.barcodeType}
              onChange={(e) => {
                set("barcodeType", e.target.value as BarcodeType);
                clear("sku");
              }}
              className={inputCls}
            >
              {BARCODE_TYPES.map((b) => (
                <option key={b} value={b}>
                  {BARCODE_TYPE_LABELS[b]}
                </option>
              ))}
            </select>
            {err("barcodeType")}
          </div>
          {select("categoryId", "products.field.category", props.categories)}
          {select("brandId", "products.field.brand", props.brands)}
        </div>
      </section>

      <section className={card} aria-labelledby={`${uid}-units`}>
        <h2 id={`${uid}-units`} className={h2}>
          {t("products.section.units")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            {label("unitId", "products.field.unit", true)}
            <select
              {...aria("unitId", true)}
              value={v.unitId}
              onChange={(e) => {
                const unitId = e.target.value;
                // A pack cannot use the stock unit: clear that choice instead of hiding it.
                setV((prev) => ({
                  ...prev,
                  unitId,
                  packs: prev.packs.map((p) => (p.unitId === unitId ? { ...p, unitId: "" } : p)),
                }));
                clear("unitId");
              }}
              className={inputCls}
            >
              <option value="">{t("products.chooseUnit")}</option>
              {stockUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.shortName})
                </option>
              ))}
            </select>
            {hintOf("unitId", "products.field.unitHint")}
            {err("unitId")}
          </div>
          {text("alertQuantity", "products.field.alertQuantity", {
            max: 7,
            inputMode: "numeric",
            hint: "products.field.alertQuantityHint",
          })}
          {text("rackLocation", "products.field.rackLocation", { max: 60 })}
        </div>

        <fieldset className="mt-5">
          <legend className="text-sm font-semibold text-ink">{t("products.field.packs")}</legend>
          <p className="mt-1 text-xs text-muted">{t("products.field.packsHint")}</p>
          {err("packs")}
          <ul className="mt-2 flex flex-col gap-3">
            {v.packs.map((p, i) => {
              const uk = `packs.${i}.unitId`;
              const qk = `packs.${i}.quantity`;
              return (
                <li key={i} className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1 basis-full sm:basis-40">
                    <label htmlFor={fid(uk)} className="sr-only">
                      {t("products.field.packUnit")} {i + 1}
                    </label>
                    <select
                      {...aria(uk)}
                      value={p.unitId}
                      onChange={(e) => choosePackUnit(i, e.target.value)}
                      className={inputCls}
                    >
                      <option value="">{t("products.chooseUnit")}</option>
                      {packUnits.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.shortName})
                        </option>
                      ))}
                    </select>
                    {err(uk)}
                  </div>
                  <span aria-hidden className="flex h-10 items-center text-sm text-muted">
                    =
                  </span>
                  <div className="w-28 shrink-0">
                    <label htmlFor={fid(qk)} className="sr-only">
                      {t("products.field.packQuantity")} {i + 1}
                    </label>
                    <input
                      {...aria(qk)}
                      inputMode="numeric"
                      value={p.quantity}
                      maxLength={6}
                      autoComplete="off"
                      onChange={(e) => setPack(i, { quantity: e.target.value })}
                      className={inputCls}
                    />
                    {err(qk)}
                  </div>
                  <span className="flex h-10 min-w-10 items-center text-sm text-muted">
                    {stockUnit?.shortName ?? ""}
                  </span>
                  <button
                    type="button"
                    aria-label={t("products.removePack", { n: String(i + 1) })}
                    onClick={() => {
                      setV((prev) => ({ ...prev, packs: prev.packs.filter((_, j) => j !== i) }));
                      dropRowErrors("packs");
                    }}
                    className={removeBtn}
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
          {v.packs.length < MAX_PACKS && (
            <button
              type="button"
              onClick={() =>
                setV((prev) => ({ ...prev, packs: [...prev.packs, { unitId: "", quantity: "" }] }))
              }
              className={addBtn}
            >
              <Plus aria-hidden className="size-4" />
              {t("products.addPack")}
            </button>
          )}
        </fieldset>
      </section>

      <section className={card} aria-labelledby={`${uid}-prices`}>
        <h2 id={`${uid}-prices`} className={h2}>
          {t("products.section.prices")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text("purchasePrice", "products.field.purchasePrice", {
            max: 16,
            inputMode: "decimal",
          })}
          {text("sellingPrice", "products.field.sellingPrice", {
            required: true,
            max: 16,
            inputMode: "decimal",
          })}
          <div>
            <p className="mb-1 block text-sm font-semibold text-ink">
              {t("products.field.margin")}
            </p>
            <p
              aria-live="polite"
              className={`flex min-h-10 items-center text-sm ${margin !== null && margin < 0 ? "font-semibold text-danger" : "text-ink"}`}
            >
              {margin === null
                ? t("products.marginNone")
                : margin < 0
                  ? `${formatPercentBp(margin)} % · ${t("products.marginBelowCost")}`
                  : `${formatPercentBp(margin)} %`}
            </p>
          </div>
        </div>
      </section>

      <section className={card} aria-labelledby={`${uid}-more`}>
        <h2 id={`${uid}-more`} className={h2}>
          {t("products.section.more")}
        </h2>
        <fieldset>
          <legend className="text-sm font-semibold text-ink">{t("products.field.barcodes")}</legend>
          <p className="mt-1 text-xs text-muted">{t("products.field.barcodesHint")}</p>
          {err("barcodes")}
          <ul className="mt-2 flex flex-col gap-3">
            {v.barcodes.map((code, i) => {
              const k = `barcodes.${i}`;
              return (
                <li key={i} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 sm:max-w-sm">
                    <label htmlFor={fid(k)} className="sr-only">
                      {t("products.field.barcode")} {i + 1}
                    </label>
                    <input
                      {...aria(k)}
                      value={code}
                      maxLength={40}
                      autoComplete="off"
                      onChange={(e) => {
                        const value = e.target.value;
                        setV((prev) => ({
                          ...prev,
                          barcodes: prev.barcodes.map((c, j) => (j === i ? value : c)),
                        }));
                        clear(k, "barcodes");
                      }}
                      className={inputCls}
                    />
                    {err(k)}
                  </div>
                  <button
                    type="button"
                    aria-label={t("products.removeBarcode", { n: String(i + 1) })}
                    onClick={() => {
                      setV((prev) => ({
                        ...prev,
                        barcodes: prev.barcodes.filter((_, j) => j !== i),
                      }));
                      dropRowErrors("barcodes");
                    }}
                    className={removeBtn}
                  >
                    <Trash2 aria-hidden className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
          {v.barcodes.length < MAX_BARCODES && (
            <button
              type="button"
              onClick={() => setV((prev) => ({ ...prev, barcodes: [...prev.barcodes, ""] }))}
              className={addBtn}
            >
              <Plus aria-hidden className="size-4" />
              {t("products.addBarcode")}
            </button>
          )}
        </fieldset>
        <div className="mt-5">
          {label("description", "products.field.description")}
          <textarea
            {...aria("description")}
            value={v.description}
            maxLength={1000}
            rows={3}
            onChange={(e) => set("description", e.target.value)}
            className={`${inputCls} h-auto py-2`}
          />
          {err("description")}
        </div>
      </section>

      {props.extra.length > 0 && (
        <section className={card} aria-labelledby={`${uid}-extra`}>
          <h2 id={`${uid}-extra`} className={h2}>
            {t("settings.fields.section")}
          </h2>
          <ExtraInputs
            fields={props.extra}
            values={custom}
            onChange={(k, value) => {
              setCustom((prev) => ({ ...prev, [k]: value }));
              clear(`customFields.${k}`);
            }}
            idOf={fid}
            errorOf={(path) => errors[path]}
            inputClass={inputCls}
          />
        </section>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => router.push(props.id ? `/products/${props.id}` : "/products")}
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
