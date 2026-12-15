import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  FileSpreadsheet,
  FileText,
  Filter,
  Plus,
  Search,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { PaymentMethod } from "@/lib/payments";
import { SALE_PAYMENT_FILTERS, SaleListQuery } from "@/lib/validation/sales";
import { CustomerPaymentDialog } from "@/components/sales/customer-payment-dialog";
import { requireStaff } from "@/server/auth/page-guard";
import { canReceivePayments } from "@/server/domain/customer-payments";
import { canReturnSales } from "@/server/domain/sale-returns";
import { canSeeSales, canSell } from "@/server/domain/sales";
import { listSales, saleFilterOptions, type SalePaymentStatus } from "@/server/domain/sales-list";

export const metadata: Metadata = { title: "All sales" };
export const dynamic = "force-dynamic";

type Col = {
  key: string;
  labelKey: MessageKey;
  sort: SaleListQuery["sort"] | null;
  money?: boolean;
};
const COLUMNS: Col[] = [
  { key: "date", labelKey: "saleList.col.date", sort: "date" },
  { key: "invoice", labelKey: "saleList.col.invoice", sort: "invoice" },
  { key: "customer", labelKey: "saleList.col.customer", sort: "customer" },
  { key: "mobile", labelKey: "saleList.col.mobile", sort: null },
  { key: "location", labelKey: "saleList.col.location", sort: "location" },
  { key: "paymentStatus", labelKey: "saleList.col.paymentStatus", sort: null },
  { key: "method", labelKey: "saleList.col.method", sort: null },
  { key: "total", labelKey: "saleList.col.total", sort: "total", money: true },
  { key: "paid", labelKey: "saleList.col.paid", sort: "paid", money: true },
  { key: "due", labelKey: "saleList.col.due", sort: "due", money: true },
  { key: "items", labelKey: "saleList.col.items", sort: "items", money: true },
  { key: "seller", labelKey: "saleList.col.seller", sort: "seller" },
  { key: "agent", labelKey: "saleList.col.agent", sort: null },
  { key: "note", labelKey: "saleList.col.note", sort: null },
  { key: "staffNote", labelKey: "saleList.col.staffNote", sort: null },
];

const BADGE: Record<SalePaymentStatus, string> = {
  paid: "bg-emerald-100 text-emerald-800",
  partial: "bg-amber-100 text-amber-900",
  due: "bg-red-100 text-red-800",
};

/** D77: List POS / All sales (S-list reference): filters, exports, columns and row actions. */
export default async function SalesListPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  const receive = canReceivePayments(ctx);
  const takeBack = canReturnSales(ctx);
  if (!canSeeSales(ctx)) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = SaleListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : SaleListQuery.parse({});
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const [data, options] = await Promise.all([listSales(ctx, q), saleFilterOptions(ctx)]);

  const defaults = SaleListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/sales?${s}` : "/sales";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
    for (const k of ["q", "branch", "customer", "seller", "agent", "from", "to"] as const) {
      if (q[k]) p.set(k, q[k]);
    }
    if (q.payment !== "all") p.set("payment", q.payment);
    return `/api/v1/sales/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  const select = (
    id: string,
    name: keyof SaleListQuery,
    label: MessageKey,
    opts: { id: string; name: string }[],
  ) => (
    <div>
      <label htmlFor={id} className={labelCls}>
        {t(label)}
      </label>
      <select id={id} name={name} defaultValue={String(q[name])} className={selectCls}>
        <option value="">{t("contacts.filter.all")}</option>
        {opts.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </div>
  );
  const dateInput = (id: string, name: "from" | "to", label: MessageKey) => (
    <div>
      <label htmlFor={id} className={labelCls}>
        {t(label)}
      </label>
      <input
        id={id}
        name={name}
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder="DD-MM-YYYY"
        defaultValue={q[name] ? formatDisplayDate(q[name]) : ""}
        className={`${selectCls} tabular-nums`}
      />
    </div>
  );

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("saleList.title")}</h1>
        <p className="text-sm text-muted">{t("saleList.subtitle")}</p>
      </div>
      {badDates && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger print:hidden"
        >
          {t("purchases.badDates")}
        </p>
      )}

      <section
        aria-labelledby="sales-filters"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
      >
        <h2
          id="sales-filters"
          className="flex items-center gap-2 text-base font-semibold text-blue-700"
        >
          <Filter aria-hidden className="size-4" />
          {t("contacts.filters")}
        </h2>
        <form action="/sales" className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="pageSize" value={q.pageSize} />
          {q.q && <input type="hidden" name="q" value={q.q} />}
          {select("sf-branch", "branch", "saleList.filter.location", options.branches)}
          {select("sf-customer", "customer", "saleList.filter.customer", options.customers)}
          <div>
            <label htmlFor="sf-payment" className={labelCls}>
              {t("saleList.filter.payment")}
            </label>
            <select id="sf-payment" name="payment" defaultValue={q.payment} className={selectCls}>
              <option value="all">{t("contacts.filter.all")}</option>
              {SALE_PAYMENT_FILTERS.map((s) => (
                <option key={s} value={s}>
                  {t(`saleList.status.${s}`)}
                </option>
              ))}
            </select>
          </div>
          {select("sf-seller", "seller", "saleList.filter.seller", options.sellers)}
          {select("sf-agent", "agent", "saleList.filter.agent", options.agents)}
          {dateInput("sf-from", "from", "saleList.filter.from")}
          {dateInput("sf-to", "to", "saleList.filter.to")}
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

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t("saleList.all")}</h2>
          {canSell(ctx) && (
            <Link
              href="/pos"
              className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
            >
              <Plus aria-hidden className="size-4" />
              {t("contacts.add")}
            </Link>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 print:hidden">
          <PageSizeSelect value={q.pageSize} />
          <div className="flex flex-wrap gap-2">
            <a href={exportHref("csv")} className={toolBtn}>
              <FileText aria-hidden className="size-4" />
              {t("common.exportCsv")}
            </a>
            <a href={exportHref("xlsx")} className={toolBtn}>
              <FileSpreadsheet aria-hidden className="size-4" />
              {t("common.exportExcel")}
            </a>
            <PrintButton />
            <ColumnVisibility
              tableId="sales-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/sales"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            {(["branch", "customer", "seller", "agent", "from", "to"] as const).map((k) =>
              q[k] ? <input key={k} type="hidden" name={k} value={q[k]} /> : null,
            )}
            {q.payment !== "all" && <input type="hidden" name="payment" value={q.payment} />}
            <label className="sr-only" htmlFor="sales-q">
              {t("common.search")}
            </label>
            <input
              id="sales-q"
              name="q"
              type="search"
              defaultValue={q.q}
              placeholder={`${t("common.search")} …`}
              className="h-9 w-full min-w-0 rounded-md border border-line px-3 text-sm sm:w-56"
            />
            <button
              type="submit"
              className="flex h-9 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-semibold text-white"
            >
              <Search aria-hidden className="size-4" />
              {t("common.search")}
            </button>
          </form>
        </div>
        <p className="mt-2 text-xs text-muted print:hidden">{t("agents.pdfHint")}</p>

        <div id="sales-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1400px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
                {COLUMNS.map((c) => {
                  const active = c.sort !== null && q.sort === c.sort;
                  const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      data-col={c.key}
                      scope="col"
                      aria-sort={
                        active ? (q.dir === "asc" ? "ascending" : "descending") : undefined
                      }
                      className={`px-3 py-2.5 font-semibold ${c.money ? "text-right" : ""}`}
                    >
                      {c.sort ? (
                        <Link
                          href={link({
                            sort: c.sort,
                            dir: active && q.dir === "asc" ? "desc" : "asc",
                            page: 1,
                          })}
                          className="inline-flex items-center gap-1 hover:text-blue-700"
                        >
                          {t(c.labelKey)}
                          <Icon aria-hidden className="size-3.5 text-muted print:hidden" />
                        </Link>
                      ) : (
                        t(c.labelKey)
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length + 1} className="px-3 py-8 text-center text-muted">
                    {t("common.noRows")}
                  </td>
                </tr>
              )}
              {data.items.map((s) => {
                const cells: Record<string, React.ReactNode> = {
                  date: (
                    <span className="tabular-nums whitespace-nowrap">
                      {formatDisplayDateTime(new Date(s.soldAt))}
                    </span>
                  ),
                  invoice: <span className="font-medium whitespace-nowrap">{s.invoiceNo}</span>,
                  customer: s.customerName,
                  mobile: s.customerMobile ?? "",
                  location: s.branchName,
                  paymentStatus: (
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${BADGE[s.paymentStatus]}`}
                    >
                      {t(`saleList.status.${s.paymentStatus}`)}
                    </span>
                  ),
                  method: s.methods.length
                    ? s.methods.map((m) => t(`payments.method.${m as PaymentMethod}`)).join(", ")
                    : "—",
                  total: formatTaka(s.total),
                  paid: formatTaka(s.paid),
                  due: formatTaka(s.due),
                  items: s.items,
                  seller: s.soldByName,
                  agent: s.agentName ?? "",
                  note: s.note ?? "",
                  staffNote: s.staffNote ?? "",
                };
                return (
                  <tr
                    key={s.id}
                    data-invoice={s.invoiceNo}
                    className="border-b border-line/70 odd:bg-slate-50/60"
                  >
                    <td className="px-3 py-2 align-top print:hidden">
                      <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
                        <Link
                          href={`/sales/${s.id}`}
                          aria-label={`${t("common.view")} ${s.invoiceNo}`}
                          className="h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                        >
                          {t("common.view")}
                        </Link>
                        <Link
                          href={`/sales/${s.id}/receipt?paper=80mm`}
                          aria-label={`${t("saleList.receipt")} ${s.invoiceNo}`}
                          className="h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                        >
                          {t("saleList.receipt")}
                        </Link>
                        <Link
                          href={`/sales/${s.id}/receipt?paper=a4`}
                          aria-label={`${t("saleList.invoiceA4")} ${s.invoiceNo}`}
                          className="h-8 rounded-md border border-line px-2.5 text-xs leading-8 font-semibold text-blue-700 hover:bg-slate-50"
                        >
                          {t("saleList.invoiceA4")}
                        </Link>
                        {takeBack && (
                          <Link
                            href={`/sales/${s.id}/return`}
                            aria-label={`${t("saleReturns.action")} ${s.invoiceNo}`}
                            className="h-8 rounded-md border border-line px-2.5 text-xs leading-8 font-semibold text-blue-700 hover:bg-slate-50"
                          >
                            {t("saleReturns.action")}
                          </Link>
                        )}
                        {receive && s.due > 0 && (
                          <CustomerPaymentDialog
                            compact
                            customer={{
                              id: s.customerId,
                              name: s.customerName,
                              due: 0,
                              advance: 0,
                            }}
                            sale={{ id: s.id, invoiceNo: s.invoiceNo, due: s.due }}
                          />
                        )}
                      </div>
                    </td>
                    {COLUMNS.map((col) => (
                      <td
                        key={col.key}
                        data-col={col.key}
                        className={`px-3 py-2.5 align-top ${col.money ? "text-right tabular-nums" : ""}`}
                      >
                        {cells[col.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data.total > 0 && (
          <p
            id="sales-grand-total"
            className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm"
          >
            <span>
              <span className="text-muted">{t("saleList.sumTotal")}: </span>
              <span data-sum="total" className="font-semibold tabular-nums">
                {formatTaka(data.grandTotal)}
              </span>
            </span>
            <span>
              <span className="text-muted">{t("saleList.sumPaid")}: </span>
              <span data-sum="paid" className="font-semibold tabular-nums">
                {formatTaka(data.paidTotal)}
              </span>
            </span>
            <span>
              <span className="text-muted">{t("saleList.sumDue")}: </span>
              <span data-sum="due" className="font-semibold tabular-nums">
                {formatTaka(data.dueTotal)}
              </span>
            </span>
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm print:hidden">
          <p className="text-muted">
            {t("common.showing", { from: String(from), to: String(to), total: String(data.total) })}
          </p>
          <nav aria-label="Pagination" className="flex items-center gap-1">
            {q.page > 1 ? (
              <Link
                href={link({ page: q.page - 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9"
              >
                {t("common.previous")}
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="h-9 rounded-md border border-line bg-slate-50 px-3 leading-9 text-slate-500"
              >
                {t("common.previous")}
              </span>
            )}
            <span className="h-9 rounded-md bg-blue-700 px-3 leading-9 font-semibold text-white">
              {q.page} / {pages}
            </span>
            {q.page < pages ? (
              <Link
                href={link({ page: q.page + 1 })}
                className="h-9 rounded-md border border-line px-3 leading-9"
              >
                {t("common.next")}
              </Link>
            ) : (
              <span
                aria-disabled="true"
                className="h-9 rounded-md border border-line bg-slate-50 px-3 leading-9 text-slate-500"
              >
                {t("common.next")}
              </span>
            )}
          </nav>
        </div>
      </section>
    </div>
  );
}
