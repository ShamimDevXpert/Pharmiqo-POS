import { FileSpreadsheet, FileText, Filter, Plus, Search } from "lucide-react";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { SaleDraftListQuery } from "@/lib/validation/sales";
import { requireStaff } from "@/server/auth/page-guard";
import { draftFilterOptions, listDrafts } from "@/server/domain/sale-drafts";
import { canSeeSales, canSell, canViewAllSales } from "@/server/domain/sales";

type Kind = "draft" | "quotation";
type Col = { key: string; labelKey: MessageKey; money?: boolean };
const COLUMNS: Col[] = [
  { key: "date", labelKey: "saleList.col.date" },
  { key: "ref", labelKey: "drafts.col.ref" },
  { key: "status", labelKey: "drafts.col.status" },
  { key: "customer", labelKey: "saleList.col.customer" },
  { key: "mobile", labelKey: "saleList.col.mobile" },
  { key: "location", labelKey: "saleList.col.location" },
  { key: "items", labelKey: "saleList.col.items", money: true },
  { key: "total", labelKey: "saleList.col.total", money: true },
  { key: "seller", labelKey: "saleList.col.seller" },
  { key: "agent", labelKey: "saleList.col.agent" },
  { key: "note", labelKey: "saleList.col.note" },
  { key: "staffNote", labelKey: "saleList.col.staffNote" },
];

/** D82: Sell → Drafts and Sell → Quotations. */
export async function DraftListPage(props: {
  kind: Kind;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { kind } = props;
  const ctx = await requireStaff();
  if (!canSeeSales(ctx)) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = SaleDraftListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : SaleDraftListQuery.parse({});
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const [data, options] = await Promise.all([
    listDrafts(ctx, kind, q),
    draftFilterOptions(ctx, kind),
  ]);
  const base = kind === "draft" ? "/sales/drafts" : "/sales/quotations";
  const tableId = kind === "draft" ? "drafts-table" : "quotations-table";
  const defaults = SaleDraftListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ kind, format, status: q.status });
    for (const k of ["q", "branch", "customer", "seller", "from", "to"] as const) {
      if (q[k]) p.set(k, q[k]);
    }
    return `/api/v1/sale-drafts/export?${p.toString()}`;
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
    name: "branch" | "customer" | "seller",
    label: MessageKey,
    opts: { id: string; name: string }[],
  ) => (
    <div>
      <label htmlFor={id} className={labelCls}>
        {t(label)}
      </label>
      <select id={id} name={name} defaultValue={q[name]} className={selectCls}>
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
        <h1 className="text-2xl font-semibold text-navy">{t(`drafts.title.${kind}`)}</h1>
        <p className="text-sm text-muted">{t(`drafts.subtitle.${kind}`)}</p>
      </div>
      {badDates && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-danger print:hidden"
        >
          {t("purchases.badDates")}
        </p>
      )}
      {flat.deleted === "1" && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {t("drafts.deleted")}
        </p>
      )}
      <section
        aria-labelledby="draft-filters"
        className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-5 print:hidden"
      >
        <h2
          id="draft-filters"
          className="flex items-center gap-2 text-base font-semibold text-blue-700"
        >
          <Filter aria-hidden className="size-4" />
          {t("contacts.filters")}
        </h2>
        <form action={base} className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="pageSize" value={q.pageSize} />
          {q.q && <input type="hidden" name="q" value={q.q} />}
          {select("df-branch", "branch", "saleList.filter.location", options.branches)}
          {select("df-customer", "customer", "saleList.filter.customer", options.customers)}
          {select("df-seller", "seller", "saleList.filter.seller", options.sellers)}
          <div>
            <label htmlFor="df-status" className={labelCls}>
              {t("drafts.filter.status")}
            </label>
            <select id="df-status" name="status" defaultValue={q.status} className={selectCls}>
              <option value="open">{t("drafts.status.open")}</option>
              <option value="sold">{t("drafts.status.sold")}</option>
              <option value="all">{t("contacts.filter.all")}</option>
            </select>
          </div>
          {dateInput("df-from", "from", "saleList.filter.from")}
          {dateInput("df-to", "to", "saleList.filter.to")}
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
          <h2 className="text-lg font-semibold text-navy">{t(`drafts.all.${kind}`)}</h2>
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
        <p className="mt-1 text-xs text-muted">{t("drafts.addHint")}</p>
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
              tableId={tableId}
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action={base}
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            {(["branch", "customer", "seller", "from", "to"] as const).map((k) =>
              q[k] ? <input key={k} type="hidden" name={k} value={q[k]} /> : null,
            )}
            {q.status !== "open" && <input type="hidden" name="status" value={q.status} />}
            <label className="sr-only" htmlFor="drafts-q">
              {t("common.search")}
            </label>
            <input
              id="drafts-q"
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

        <div id={tableId} className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1200px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    data-col={c.key}
                    scope="col"
                    className={`px-3 py-2.5 font-semibold ${c.money ? "text-right" : ""}`}
                  >
                    {t(c.labelKey)}
                  </th>
                ))}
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
              {data.items.map((d) => {
                const cells: Record<string, React.ReactNode> = {
                  date: (
                    <span className="tabular-nums whitespace-nowrap">
                      {formatDisplayDateTime(new Date(d.createdAt))}
                    </span>
                  ),
                  ref: <span className="font-medium whitespace-nowrap">{d.refNo}</span>,
                  status:
                    d.status === "sold" ? (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-emerald-800">
                        {t("drafts.soldAs", { invoice: d.invoiceNo ?? "" })}
                      </span>
                    ) : (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold text-slate-700">
                        {t("drafts.status.open")}
                      </span>
                    ),
                  customer: d.customerName,
                  mobile: d.customerMobile ?? "",
                  location: d.branchName,
                  items: d.items,
                  total: formatTaka(d.total),
                  seller: d.createdByName,
                  agent: d.agentName ?? "",
                  note: d.note ?? "",
                  staffNote: d.staffNote ?? "",
                };
                const mayDelete = d.status === "open" && (d.mine || canViewAllSales(ctx));
                return (
                  <tr
                    key={d.id}
                    data-ref={d.refNo}
                    className="border-b border-line/70 odd:bg-slate-50/60"
                  >
                    <td className="px-3 py-2 align-top print:hidden">
                      <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
                        <Link
                          href={`/sales/drafts/${d.id}`}
                          aria-label={`${t("common.view")} ${d.refNo}`}
                          className="h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                        >
                          {t("common.view")}
                        </Link>
                        {d.status === "open" && d.mine && canSell(ctx) && (
                          <Link
                            href={`/pos?open=${d.id}`}
                            aria-label={`${t("drafts.openInPos")} ${d.refNo}`}
                            className="h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                          >
                            {t("drafts.openInPos")}
                          </Link>
                        )}
                        {kind === "quotation" && (
                          <Link
                            href={`/sales/drafts/${d.id}/print?paper=a4`}
                            aria-label={`${t("drafts.print")} ${d.refNo}`}
                            className="h-8 rounded-md border border-line px-2.5 text-xs leading-8 font-semibold text-blue-700 hover:bg-slate-50"
                          >
                            {t("drafts.print")}
                          </Link>
                        )}
                        {d.status === "sold" && d.saleId && (
                          <Link
                            href={`/sales/${d.saleId}`}
                            aria-label={`${t("drafts.viewSale")} ${d.invoiceNo ?? ""}`}
                            className="h-8 rounded-md border border-line px-2.5 text-xs leading-8 font-semibold text-blue-700 hover:bg-slate-50"
                          >
                            {t("drafts.viewSale")}
                          </Link>
                        )}
                        {mayDelete && (
                          <DeleteButton
                            id={d.id}
                            name={d.refNo}
                            endpoint={`/api/v1/sale-drafts/${d.id}`}
                            confirmText={t("drafts.deleteConfirm", { ref: d.refNo })}
                            afterHref={`${base}?deleted=1`}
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
