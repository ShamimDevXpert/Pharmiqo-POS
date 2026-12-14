import { Filter } from "lucide-react";
import { t } from "@/lib/i18n";
import type { ProductListQuery } from "@/lib/validation/products";

type Option = { id: string; name: string };

/** V01 0:24 filter panel, as a plain GET form (works without JavaScript). */
export function ProductFilters(props: {
  action: string;
  q: ProductListQuery;
  categories: Option[];
  brands: Option[];
  /** Stock units only (plain units). */
  units: Option[];
}) {
  const { q } = props;
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  return (
    <section
      aria-labelledby="products-filters"
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
    >
      <h2
        id="products-filters"
        className="flex items-center gap-2 text-base font-semibold text-blue-700"
      >
        <Filter aria-hidden className="size-4" />
        {t("contacts.filters")}
      </h2>
      <form
        action={props.action}
        className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        <input type="hidden" name="pageSize" value={q.pageSize} />
        {q.q && <input type="hidden" name="q" value={q.q} />}
        <div>
          <label htmlFor="pf-category" className={labelCls}>
            {t("products.filter.category")}
          </label>
          <select id="pf-category" name="category" defaultValue={q.category} className={selectCls}>
            <option value="">{t("contacts.filter.all")}</option>
            <option value="none">{t("products.filter.noCategory")}</option>
            {props.categories.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pf-brand" className={labelCls}>
            {t("products.filter.brand")}
          </label>
          <select id="pf-brand" name="brand" defaultValue={q.brand} className={selectCls}>
            <option value="">{t("contacts.filter.all")}</option>
            <option value="none">{t("products.filter.noBrand")}</option>
            {props.brands.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pf-unit" className={labelCls}>
            {t("products.filter.unit")}
          </label>
          <select id="pf-unit" name="unit" defaultValue={q.unit} className={selectCls}>
            <option value="">{t("contacts.filter.all")}</option>
            {props.units.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="pf-status" className={labelCls}>
            {t("contacts.filter.status")}
          </label>
          <select id="pf-status" name="status" defaultValue={q.status} className={selectCls}>
            <option value="all">{t("contacts.filter.all")}</option>
            <option value="active">{t("contacts.status.active")}</option>
            <option value="inactive">{t("contacts.status.inactive")}</option>
          </select>
        </div>
        <div>
          <button
            type="submit"
            className="h-10 rounded-md bg-navy px-4 text-sm font-semibold text-white"
          >
            {t("contacts.filter.apply")}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Hidden inputs that keep the active filters when the search box submits. */
export function FilterCarry({ q }: { q: ProductListQuery }) {
  return (
    <>
      <input type="hidden" name="pageSize" value={q.pageSize} />
      {q.status !== "all" && <input type="hidden" name="status" value={q.status} />}
      {q.category && <input type="hidden" name="category" value={q.category} />}
      {q.brand && <input type="hidden" name="brand" value={q.brand} />}
      {q.unit && <input type="hidden" name="unit" value={q.unit} />}
    </>
  );
}
