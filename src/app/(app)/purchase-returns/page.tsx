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
import { ReturnStatusBadge } from "@/components/purchases/return-pages";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { PurchaseReturnListQuery } from "@/lib/validation/purchase-returns";
import { requireStaff } from "@/server/auth/page-guard";
import { canReturnPurchases, listReturns } from "@/server/domain/purchase-returns";
import { canViewPurchases, purchaseFilterOptions } from "@/server/domain/purchases";

export const metadata: Metadata = { title: "Purchase returns" };
export const dynamic = "force-dynamic";

type Col = {
  key: string;
  labelKey: MessageKey;
  sort: PurchaseReturnListQuery["sort"] | null;
  money?: boolean;
};
const COLUMNS: Col[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "purchases.col.reference", sort: "reference" },
  { key: "parent", labelKey: "returns.col.parent", sort: "parent" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "supplier", labelKey: "purchases.col.supplier", sort: "supplier" },
  { key: "paymentStatus", labelKey: "purchases.col.paymentStatus", sort: null },
  { key: "total", labelKey: "purchases.col.total", sort: "total", money: true },
  { key: "due", labelKey: "purchases.col.due", sort: "due", money: true },
];

const shown = (iso: string) => (iso ? formatDisplayDate(iso) : "");

/** V01 0:51 purchase return list (D01 §5.6). */
export default async function PurchaseReturnsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  if (!canViewPurchases(ctx)) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = PurchaseReturnListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : PurchaseReturnListQuery.parse({});
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const [data, options] = await Promise.all([listReturns(ctx, q), purchaseFilterOptions(ctx)]);

  const defaults = PurchaseReturnListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/purchase-returns?${s}` : "/purchase-returns";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
    for (const k of ["q", "branch", "supplier", "purchase", "from", "to"] as const) {
      if (q[k]) p.set(k, q[k]);
    }
    if (q.payment !== "all") p.set("payment", q.payment);
    return `/api/v1/purchase-returns/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";
  const selectCls = "h-10 w-full rounded-md border border-line bg-white px-3 text-sm";
  const labelCls = "mb-1 block text-sm font-semibold";
  const pageBtn = "h-9 rounded-md border border-line px-3 leading-9";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("returns.title")}</h1>
        <p className="text-sm text-muted">{t("returns.subtitle")}</p>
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
        aria-labelledby="returns-filters"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
      >
        <h2
          id="returns-filters"
          className="flex items-center gap-2 text-base font-semibold text-blue-700"
        >
          <Filter aria-hidden className="size-4" />
          {t("contacts.filters")}
        </h2>
        <form
          action="/purchase-returns"
          className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          <input type="hidden" name="pageSize" value={q.pageSize} />
          {q.q && <input type="hidden" name="q" value={q.q} />}
          {q.purchase && <input type="hidden" name="purchase" value={q.purchase} />}
          <div>
            <label htmlFor="rf-branch" className={labelCls}>
              {t("purchases.filter.location")}
            </label>
            <select id="rf-branch" name="branch" defaultValue={q.branch} className={selectCls}>
              <option value="">{t("contacts.filter.all")}</option>
              {options.branches.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rf-supplier" className={labelCls}>
              {t("purchases.filter.supplier")}
            </label>
            <select
              id="rf-supplier"
              name="supplier"
              defaultValue={q.supplier}
              className={selectCls}
            >
              <option value="">{t("contacts.filter.all")}</option>
              {options.suppliers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rf-payment" className={labelCls}>
              {t("purchases.filter.payment")}
            </label>
            <select id="rf-payment" name="payment" defaultValue={q.payment} className={selectCls}>
              <option value="all">{t("contacts.filter.all")}</option>
              <option value="unpaid">{t("returns.status.unpaid")}</option>
              <option value="due">{t("returns.status.due")}</option>
              <option value="partial">{t("returns.status.partial")}</option>
              <option value="paid">{t("returns.status.paid")}</option>
            </select>
          </div>
          <div>
            <label htmlFor="rf-from" className={labelCls}>
              {t("purchases.filter.from")}
            </label>
            <input
              id="rf-from"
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
            <label htmlFor="rf-to" className={labelCls}>
              {t("purchases.filter.to")}
            </label>
            <input
              id="rf-to"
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

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t("returns.all")}</h2>
          {canReturnPurchases(ctx) && (
            <Link
              href="/purchase-returns/new"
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
              tableId="returns-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/purchase-returns"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            {q.payment !== "all" && <input type="hidden" name="payment" value={q.payment} />}
            {(["branch", "supplier", "purchase", "from", "to"] as const).map(
              (k) => q[k] && <input key={k} type="hidden" name={k} value={q[k]} />,
            )}
            <label className="sr-only" htmlFor="returns-q">
              {t("common.search")}
            </label>
            <input
              id="returns-q"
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

        <div id="returns-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse text-sm">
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
              {data.items.map((r) => {
                const cells: Record<string, React.ReactNode> = {
                  date: <span className="tabular-nums">{formatDisplayDate(r.returnDate)}</span>,
                  reference: <span className="font-medium whitespace-nowrap">{r.referenceNo}</span>,
                  parent: (
                    <Link
                      href={`/purchases/${r.purchaseId}`}
                      className="whitespace-nowrap text-blue-700 hover:underline"
                    >
                      {r.purchaseReferenceNo}
                    </Link>
                  ),
                  location: r.branchName,
                  supplier: r.supplierName,
                  paymentStatus: <ReturnStatusBadge status={r.paymentStatus} />,
                  total: formatTaka(r.total),
                  due: formatTaka(r.due),
                };
                return (
                  <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                    <td className="px-3 py-2 align-top print:hidden">
                      <Link
                        href={`/purchase-returns/${r.id}`}
                        aria-label={`${t("common.view")} ${r.referenceNo}`}
                        className="inline-block h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                      >
                        {t("common.view")}
                      </Link>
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
            id="returns-grand-total"
            className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm"
          >
            <span>
              <span className="text-muted">{t("returns.listTotal")}: </span>
              <span data-sum="total" className="font-semibold tabular-nums">
                {formatTaka(data.grandTotal)}
              </span>
            </span>
            <span>
              <span className="text-muted">{t("returns.listDue")}: </span>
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
              <Link href={link({ page: q.page - 1 })} className={pageBtn}>
                {t("common.previous")}
              </Link>
            ) : (
              <span aria-disabled="true" className={`${pageBtn} bg-slate-50 text-slate-500`}>
                {t("common.previous")}
              </span>
            )}
            <span className="h-9 rounded-md bg-blue-700 px-3 leading-9 font-semibold text-white">
              {q.page} / {pages}
            </span>
            {q.page < pages ? (
              <Link href={link({ page: q.page + 1 })} className={pageBtn}>
                {t("common.next")}
              </Link>
            ) : (
              <span aria-disabled="true" className={`${pageBtn} bg-slate-50 text-slate-500`}>
                {t("common.next")}
              </span>
            )}
          </nav>
        </div>
      </section>
    </div>
  );
}
