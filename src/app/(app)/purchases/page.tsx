import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PurchaseFilterCarry, PurchaseFilters } from "@/components/purchases/purchase-filters";
import { PaymentStatusBadge, StatusBadge } from "@/components/purchases/purchase-pages";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { PurchaseListQuery } from "@/lib/validation/purchases";
import { requireStaff } from "@/server/auth/page-guard";
import {
  canManagePurchases,
  canViewPurchases,
  listPurchases,
  purchaseFilterOptions,
} from "@/server/domain/purchases";

export const metadata: Metadata = { title: "Purchases" };
export const dynamic = "force-dynamic";

type Col = {
  key: string;
  labelKey: MessageKey;
  sort: PurchaseListQuery["sort"] | null;
  money?: boolean;
};
const COLUMNS: Col[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "purchases.col.reference", sort: "reference" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "supplier", labelKey: "purchases.col.supplier", sort: "supplier" },
  { key: "status", labelKey: "purchases.col.status", sort: "status" },
  { key: "total", labelKey: "purchases.col.total", sort: "total", money: true },
  { key: "paymentStatus", labelKey: "purchases.col.paymentStatus", sort: null },
  { key: "due", labelKey: "purchases.col.due", sort: "due", money: true },
  { key: "addedBy", labelKey: "purchases.col.addedBy", sort: "added" },
];

/** V01 0:48 purchases list, with payment status and payment due (D01 §5.2). */
export default async function PurchasesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  if (!canViewPurchases(ctx)) return <Forbidden />;
  const canManage = canManagePurchases(ctx);
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = PurchaseListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : PurchaseListQuery.parse({});
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const [data, options] = await Promise.all([listPurchases(ctx, q), purchaseFilterOptions(ctx)]);
  const notice = flat.deleted ? t("purchases.deleted") : null;

  const defaults = PurchaseListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/purchases?${s}` : "/purchases";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir, status: q.status });
    for (const k of ["q", "branch", "supplier", "from", "to"] as const) if (q[k]) p.set(k, q[k]);
    if (q.payment !== "all") p.set("payment", q.payment);
    return `/api/v1/purchases/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("purchases.title")}</h1>
        <p className="text-sm text-muted">{t("purchases.subtitle")}</p>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}
      {badDates && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger print:hidden"
        >
          {t("purchases.badDates")}
        </p>
      )}

      <PurchaseFilters q={q} branches={options.branches} suppliers={options.suppliers} />

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t("purchases.all")}</h2>
          {canManage && (
            <Link
              href="/purchases/new"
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
              tableId="purchases-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/purchases"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <PurchaseFilterCarry q={q} />
            <label className="sr-only" htmlFor="purchases-q">
              {t("common.search")}
            </label>
            <input
              id="purchases-q"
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

        <div id="purchases-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-sm">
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
              {data.items.map((p) => {
                const cells: Record<string, React.ReactNode> = {
                  date: <span className="tabular-nums">{formatDisplayDate(p.purchaseDate)}</span>,
                  reference: <span className="font-medium whitespace-nowrap">{p.referenceNo}</span>,
                  location: p.branchName,
                  supplier: p.supplierName,
                  status: <StatusBadge status={p.status} />,
                  total: formatTaka(p.total),
                  paymentStatus: <PaymentStatusBadge status={p.paymentStatus} />,
                  due: p.status === "received" ? formatTaka(p.due) : "—",
                  addedBy: p.addedBy,
                };
                const mayChange = canManage && p.status === "ordered";
                return (
                  <tr key={p.id} className="border-b border-line/70 odd:bg-slate-50/60">
                    <td className="px-3 py-2 align-top print:hidden">
                      <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
                        <Link
                          href={`/purchases/${p.id}`}
                          aria-label={`${t("common.view")} ${p.referenceNo}`}
                          className="h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                        >
                          {t("common.view")}
                        </Link>
                        {mayChange && (
                          <Link
                            href={`/purchases/${p.id}/edit`}
                            aria-label={`${t("common.edit")} ${p.referenceNo}`}
                            className="h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                          >
                            {t("common.edit")}
                          </Link>
                        )}
                        {mayChange && (
                          <DeleteButton
                            id={p.id}
                            name={p.referenceNo}
                            endpoint={`/api/v1/purchases/${p.id}`}
                            confirmText={t("purchases.deleteConfirm", { reference: p.referenceNo })}
                            afterHref="/purchases?deleted=1"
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
            id="purchases-grand-total"
            className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm"
          >
            <span>
              <span className="text-muted">{t("purchases.listTotal")}: </span>
              <span data-sum="total" className="font-semibold tabular-nums">
                {formatTaka(data.grandTotal)}
              </span>
            </span>
            <span>
              <span className="text-muted">{t("purchases.listPaid")}: </span>
              <span data-sum="paid" className="font-semibold tabular-nums">
                {formatTaka(data.paidTotal)}
              </span>
            </span>
            <span>
              <span className="text-muted">{t("purchases.listDue")}: </span>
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
