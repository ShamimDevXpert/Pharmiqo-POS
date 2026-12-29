import { Filter } from "lucide-react";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import {
  ListPager,
  ListToolbar,
  listLinker,
  SortHeaders,
  type ListColumn,
} from "@/components/stock/list-parts";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { ExpiryState } from "@/lib/stock";
import {
  EXPIRY_VIEWS,
  STOCK_VIEWS,
  StockExpiryQuery,
  StockReportQuery,
} from "@/lib/validation/stock-views";
import { requireStaff } from "@/server/auth/page-guard";
import { canViewStock } from "@/server/domain/stock";
import {
  stockExpiry,
  stockFilterOptions,
  stockReport,
  type StockStatus,
} from "@/server/domain/stock-views";

type Raw = Record<string, string | string[] | undefined>;
type Option = { id: string; name: string };
const flatten = (raw: Raw) =>
  Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
const card =
  "rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none";
const badge = "rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap";

const STATUS_TONE: Record<StockStatus, string> = {
  out: "bg-red-100 text-red-900",
  low: "bg-amber-100 text-amber-900",
  ok: "bg-emerald-50 text-emerald-800",
};
export function StockStatusBadge({ status }: { status: StockStatus }) {
  return (
    <span className={`${badge} ${STATUS_TONE[status]}`}>{t(`stockView.status.${status}`)}</span>
  );
}

/** Expired / expires soon, next to a date; nothing when it is far off or absent. */
export function ExpiryBadge({ state }: { state: ExpiryState }) {
  if (state !== "expired" && state !== "soon") return null;
  return (
    <span
      className={`${badge} ${state === "expired" ? "bg-red-100 text-red-900" : "bg-amber-100 text-amber-900"}`}
    >
      {t(state === "expired" ? "stock.expired" : "stock.expiresSoon")}
    </span>
  );
}

/** The two stock views, as tabs (the reference shows "Stock Report" as a tab of the product list). */
function Tabs({ current }: { current: "report" | "expiry" }) {
  const tab = (href: string, key: MessageKey, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${on ? "border-brand-blue text-navy" : "border-transparent text-muted hover:text-navy"}`}
    >
      {t(key)}
    </Link>
  );
  return (
    <nav aria-label={t("stockView.tabs")} className="flex gap-1 border-b border-line print:hidden">
      {tab("/stock", "nav.stockReport", current === "report")}
      {tab("/stock/expiry", "nav.stockExpiry", current === "expiry")}
    </nav>
  );
}

function Filters(props: {
  action: string;
  q: {
    q: string;
    branch: string;
    category: string;
    brand: string;
    unit: string;
    view: string;
    pageSize: number;
  };
  options: { branches: Option[]; categories: Option[]; brands: Option[]; units: Option[] };
  views: readonly string[];
  viewLabel: (v: string) => string;
}) {
  const { q, options } = props;
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  const select = (
    name: "branch" | "category" | "brand" | "unit",
    labelKey: MessageKey,
    list: Option[],
    none?: MessageKey,
  ) => (
    <div>
      <label htmlFor={`sf-${name}`} className={labelCls}>
        {t(labelKey)}
      </label>
      <select id={`sf-${name}`} name={name} defaultValue={q[name]} className={selectCls}>
        <option value="">{t("contacts.filter.all")}</option>
        {none && <option value="none">{t(none)}</option>}
        {list.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <section
      aria-labelledby="stock-filters"
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
    >
      <h2
        id="stock-filters"
        className="flex items-center gap-2 text-base font-semibold text-blue-700"
      >
        <Filter aria-hidden className="size-4" />
        {t("contacts.filters")}
      </h2>
      <form
        action={props.action}
        className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
      >
        <input type="hidden" name="pageSize" value={q.pageSize} />
        {q.q && <input type="hidden" name="q" value={q.q} />}
        {select("branch", "purchases.filter.location", options.branches)}
        {select(
          "category",
          "products.filter.category",
          options.categories,
          "products.filter.noCategory",
        )}
        {select("brand", "products.filter.brand", options.brands, "products.filter.noBrand")}
        {select("unit", "products.filter.unit", options.units)}
        <div>
          <label htmlFor="sf-view" className={labelCls}>
            {t("stockView.filter.view")}
          </label>
          <select id="sf-view" name="view" defaultValue={q.view} className={selectCls}>
            {props.views.map((v) => (
              <option key={v} value={v}>
                {props.viewLabel(v)}
              </option>
            ))}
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

const exporter =
  (path: string, q: Record<string, unknown>, keys: string[]) => (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format });
    for (const k of keys) if (q[k]) p.set(k, String(q[k]));
    return `${path}?${p.toString()}`;
  };
const FILTER_KEYS = ["q", "branch", "category", "brand", "unit", "view", "sort", "dir"];

type ReportSort = StockReportQuery["sort"];
const REPORT_COLUMNS: (ListColumn<ReportSort> & { costOnly?: boolean })[] = [
  { key: "product", labelKey: "stockView.col.product", sort: "name" },
  { key: "sku", labelKey: "products.col.sku", sort: "sku" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "position", labelKey: "stockDoc.col.shelf", sort: null },
  { key: "category", labelKey: "products.col.category", sort: "category" },
  { key: "brand", labelKey: "products.col.brand", sort: "brand" },
  { key: "quantity", labelKey: "stockView.col.quantity", sort: "quantity", right: true },
  { key: "alert", labelKey: "stockView.col.alert", sort: null, right: true },
  { key: "status", labelKey: "stockView.col.status", sort: null },
  { key: "expiry", labelKey: "stockView.col.nextExpiry", sort: "expiry" },
  { key: "value", labelKey: "stockView.col.value", sort: "value", right: true, costOnly: true },
];

/** D51 Stock Report: stock per product and business location. */
export async function StockReportPage(props: { searchParams: Raw }) {
  const ctx = await requireStaff();
  if (!canViewStock(ctx)) return <Forbidden />;
  const parsed = StockReportQuery.safeParse(flatten(props.searchParams));
  const q = parsed.success ? parsed.data : StockReportQuery.parse({});
  const [data, options] = await Promise.all([stockReport(ctx, q), stockFilterOptions(ctx)]);
  const columns = REPORT_COLUMNS.filter((c) => data.costVisible || !c.costOnly);
  const link = listLinker("/stock", q, StockReportQuery.parse({}));
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("nav.stockReport")}</h1>
        <p className="text-sm text-muted">{t("stockView.report.subtitle")}</p>
      </div>
      <Tabs current="report" />
      <Filters
        action="/stock"
        q={q}
        options={options}
        views={STOCK_VIEWS}
        viewLabel={(v) => t(`stockView.view.${v as (typeof STOCK_VIEWS)[number]}`)}
      />
      <section className={card}>
        <h2 className="text-lg font-semibold text-navy">{t("stockView.report.all")}</h2>
        <ListToolbar
          action="/stock"
          tableId="stock-table"
          pageSize={q.pageSize}
          search={q.q}
          exportHref={exporter("/api/v1/stock/report/export", q, FILTER_KEYS)}
          columns={columns.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
          carry={{
            branch: q.branch,
            category: q.category,
            brand: q.brand,
            unit: q.unit,
            view: q.view === "all" ? "" : q.view,
          }}
        />
        <div id="stock-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1040px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <SortHeaders columns={columns} sort={q.sort} dir={q.dir} link={link} />
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((r) => {
                const cells: Record<string, React.ReactNode> = {
                  product: (
                    <>
                      <Link
                        href={`/products/${r.productId}`}
                        className="font-medium text-blue-700 hover:underline"
                      >
                        {r.productName}
                      </Link>
                      {!r.isActive && (
                        <span className={`${badge} ml-2 bg-slate-200 text-slate-700`}>
                          {t("contacts.status.inactive")}
                        </span>
                      )}
                    </>
                  ),
                  sku: <span className="tabular-nums">{r.sku}</span>,
                  location: r.branchName,
                  position: r.position ?? "—",
                  category: r.categoryName,
                  brand: r.brandName,
                  quantity: `${r.quantity} ${r.unitShortName}`,
                  alert: r.alertQuantity === null ? "—" : r.alertQuantity,
                  status: <StockStatusBadge status={r.status} />,
                  expiry: r.nextExpiry ? (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                      {formatDisplayDate(r.nextExpiry)}
                      <ExpiryBadge state={r.expiry} />
                    </span>
                  ) : (
                    "—"
                  ),
                  value: r.value === null ? null : formatTaka(r.value),
                };
                return (
                  <tr
                    key={`${r.productId}-${r.branchId}`}
                    className="border-b border-line/70 odd:bg-slate-50/60"
                  >
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        data-col={c.key}
                        className={`px-3 py-2.5 align-top ${c.right ? "text-right tabular-nums" : ""}`}
                      >
                        {cells[c.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.valueTotal !== null && data.total > 0 && (
          <p id="stock-value-total" className="mt-3 flex justify-end gap-2 text-sm">
            <span className="text-muted">{t("stockView.valueTotal")}:</span>
            <span data-sum="value" className="font-semibold tabular-nums">
              {formatTaka(data.valueTotal)}
            </span>
          </p>
        )}
        <ListPager page={q.page} pageSize={q.pageSize} total={data.total} link={link} />
      </section>
    </div>
  );
}

type ExpirySort = StockExpiryQuery["sort"];
const EXPIRY_COLUMNS: ListColumn<ExpirySort>[] = [
  { key: "product", labelKey: "stockView.col.product", sort: "name" },
  { key: "sku", labelKey: "products.col.sku", sort: "sku" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "quantity", labelKey: "stockView.col.left", sort: "quantity", right: true },
  { key: "lot", labelKey: "stockView.col.lot", sort: "lot" },
  { key: "expiry", labelKey: "stockView.col.expiry", sort: "expiry" },
  { key: "days", labelKey: "stockView.col.days", sort: null, right: true },
];

/** D52 Stock Expiry (V01 2:03): batches that hold stock, soonest to expire first. */
export async function StockExpiryPage(props: { searchParams: Raw }) {
  const ctx = await requireStaff();
  if (!canViewStock(ctx)) return <Forbidden />;
  const parsed = StockExpiryQuery.safeParse(flatten(props.searchParams));
  const q = parsed.success ? parsed.data : StockExpiryQuery.parse({});
  const [data, options] = await Promise.all([stockExpiry(ctx, q), stockFilterOptions(ctx)]);
  const link = listLinker("/stock/expiry", q, StockExpiryQuery.parse({}));
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("nav.stockExpiry")}</h1>
        <p className="text-sm text-muted">{t("stockView.expiry.subtitle")}</p>
      </div>
      <Tabs current="expiry" />
      <Filters
        action="/stock/expiry"
        q={q}
        options={options}
        views={EXPIRY_VIEWS}
        viewLabel={(v) => t(`stockView.expiryView.${v as (typeof EXPIRY_VIEWS)[number]}`)}
      />
      <section className={card}>
        <h2 className="text-lg font-semibold text-navy">{t("stockView.expiry.all")}</h2>
        <ListToolbar
          action="/stock/expiry"
          tableId="expiry-table"
          pageSize={q.pageSize}
          search={q.q}
          exportHref={exporter("/api/v1/stock/expiry/export", q, FILTER_KEYS)}
          columns={EXPIRY_COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
          carry={{
            branch: q.branch,
            category: q.category,
            brand: q.brand,
            unit: q.unit,
            view: q.view === "all" ? "" : q.view,
          }}
        />
        <div id="expiry-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <SortHeaders columns={EXPIRY_COLUMNS} sort={q.sort} dir={q.dir} link={link} />
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={EXPIRY_COLUMNS.length} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((r) => {
                const cells: Record<string, React.ReactNode> = {
                  product: (
                    <Link
                      href={`/products/${r.productId}`}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      {r.productName}
                    </Link>
                  ),
                  sku: <span className="tabular-nums">{r.sku}</span>,
                  location: r.branchName,
                  quantity: `${r.quantity} ${r.unitShortName}`,
                  lot: r.lotNumber ?? t("stock.noLot"),
                  expiry: r.expiryDate ? (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                      {formatDisplayDate(r.expiryDate)}
                      <ExpiryBadge state={r.expiry} />
                    </span>
                  ) : (
                    t("stock.noExpiry")
                  ),
                  days:
                    r.daysLeft === null
                      ? "—"
                      : r.daysLeft < 0
                        ? t("stockView.daysAgo", { days: String(-r.daysLeft) })
                        : r.daysLeft === 0
                          ? t("stockView.today")
                          : String(r.daysLeft),
                };
                return (
                  <tr
                    key={`${r.batchId}-${r.branchId}`}
                    className="border-b border-line/70 odd:bg-slate-50/60"
                  >
                    {EXPIRY_COLUMNS.map((c) => (
                      <td
                        key={c.key}
                        data-col={c.key}
                        className={`px-3 py-2.5 align-top ${c.right ? "text-right tabular-nums" : ""}`}
                      >
                        {cells[c.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ListPager page={q.page} pageSize={q.pageSize} total={data.total} link={link} />
      </section>
    </div>
  );
}
