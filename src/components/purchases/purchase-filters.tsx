import { Filter } from "lucide-react";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import type { PurchaseListQuery } from "@/lib/validation/purchases";

type Option = { id: string; name: string };

const shown = (iso: string) => (iso ? formatDisplayDate(iso) : "");

/** V01 0:48 filter panel, as a plain GET form (works without JavaScript). */
export function PurchaseFilters(props: {
  q: PurchaseListQuery;
  branches: Option[];
  suppliers: Option[];
}) {
  const { q } = props;
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  return (
    <section
      aria-labelledby="purchases-filters"
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
    >
      <h2
        id="purchases-filters"
        className="flex items-center gap-2 text-base font-semibold text-blue-700"
      >
        <Filter aria-hidden className="size-4" />
        {t("contacts.filters")}
      </h2>
      <form
        action="/purchases"
        className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7"
      >
        <input type="hidden" name="pageSize" value={q.pageSize} />
        {q.q && <input type="hidden" name="q" value={q.q} />}
        <div>
          <label htmlFor="uf-branch" className={labelCls}>
            {t("purchases.filter.location")}
          </label>
          <select id="uf-branch" name="branch" defaultValue={q.branch} className={selectCls}>
            <option value="">{t("contacts.filter.all")}</option>
            {props.branches.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="uf-supplier" className={labelCls}>
            {t("purchases.filter.supplier")}
          </label>
          <select id="uf-supplier" name="supplier" defaultValue={q.supplier} className={selectCls}>
            <option value="">{t("contacts.filter.all")}</option>
            {props.suppliers.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="uf-status" className={labelCls}>
            {t("purchases.filter.status")}
          </label>
          <select id="uf-status" name="status" defaultValue={q.status} className={selectCls}>
            <option value="all">{t("contacts.filter.all")}</option>
            <option value="ordered">{t("purchases.status.ordered")}</option>
            <option value="received">{t("purchases.status.received")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="uf-payment" className={labelCls}>
            {t("purchases.filter.payment")}
          </label>
          <select id="uf-payment" name="payment" defaultValue={q.payment} className={selectCls}>
            <option value="all">{t("contacts.filter.all")}</option>
            {(["unpaid", "paid", "due", "partial", "overdue", "partial_overdue"] as const).map(
              (s) => (
                <option key={s} value={s}>
                  {t(`payments.status.${s}`)}
                </option>
              ),
            )}
          </select>
        </div>
        <div>
          <label htmlFor="uf-from" className={labelCls}>
            {t("purchases.filter.from")}
          </label>
          <input
            id="uf-from"
            name="from"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            placeholder="DD-MM-YYYY"
            defaultValue={shown(q.from)}
            className={`${selectCls} tabular-nums`}
          />
        </div>
        <div>
          <label htmlFor="uf-to" className={labelCls}>
            {t("purchases.filter.to")}
          </label>
          <input
            id="uf-to"
            name="to"
            inputMode="numeric"
            autoComplete="off"
            maxLength={10}
            placeholder="DD-MM-YYYY"
            defaultValue={shown(q.to)}
            className={`${selectCls} tabular-nums`}
          />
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
export function PurchaseFilterCarry({ q }: { q: PurchaseListQuery }) {
  return (
    <>
      <input type="hidden" name="pageSize" value={q.pageSize} />
      {q.status !== "all" && <input type="hidden" name="status" value={q.status} />}
      {q.payment !== "all" && <input type="hidden" name="payment" value={q.payment} />}
      {q.branch && <input type="hidden" name="branch" value={q.branch} />}
      {q.supplier && <input type="hidden" name="supplier" value={q.supplier} />}
      {q.from && <input type="hidden" name="from" value={q.from} />}
      {q.to && <input type="hidden" name="to" value={q.to} />}
    </>
  );
}
