import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, FileText, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { GroupDialog } from "@/components/contacts/group-dialog";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { t, type MessageKey } from "@/lib/i18n";
import { formatPercentBp } from "@/lib/percent";
import { CustomerGroupListQuery } from "@/lib/validation/contacts";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listCustomerGroups } from "@/server/domain/customer-groups";

export const metadata: Metadata = { title: "Customer Groups" };
export const dynamic = "force-dynamic";

const COLUMNS: {
  key: string;
  labelKey: MessageKey;
  sort: CustomerGroupListQuery["sort"] | null;
}[] = [
  { key: "name", labelKey: "groups.col.name", sort: "name" },
  { key: "discount", labelKey: "groups.col.discount", sort: "discount" },
  { key: "customers", labelKey: "groups.col.customers", sort: null },
];

/** Two decimals as in the reference list. */
function percent2(bp: number): string {
  const [w, f = ""] = formatPercentBp(bp).split(".");
  return `${w}.${f.padEnd(2, "0")}`;
}

export default async function CustomerGroupsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("customer_groups.manage");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = CustomerGroupListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : CustomerGroupListQuery.parse({});
  const data = await listCustomerGroups(ctx, q);
  // customer_groups.manage is required to open this page, so every viewer can manage.
  const canManage = true;
  const notice =
    flat.saved === "created"
      ? t("groups.created")
      : flat.saved === "updated"
        ? t("groups.saved")
        : flat.deleted
          ? t("groups.deleted")
          : null;

  const defaults = CustomerGroupListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/customer-groups?${s}` : "/customer-groups";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
    if (q.q) p.set("q", q.q);
    return `/api/v1/customer-groups/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">{t("groups.title")}</h1>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}
      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t("groups.all")}</h2>
          <GroupDialog mode="create" />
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
              tableId="groups-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/customer-groups"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            <label className="sr-only" htmlFor="groups-q">
              {t("common.search")}
            </label>
            <input
              id="groups-q"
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

        <div id="groups-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {COLUMNS.map((c) => {
                  const active = q.sort === c.sort;
                  const Icon = !active ? ArrowUpDown : q.dir === "asc" ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      data-col={c.key}
                      scope="col"
                      aria-sort={
                        active ? (q.dir === "asc" ? "ascending" : "descending") : undefined
                      }
                      className={`px-3 py-2.5 font-semibold ${c.key === "discount" || c.key === "customers" ? "text-right" : ""}`}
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
                {canManage && (
                  <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                    {t("common.actions")}
                  </th>
                )}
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
              {data.items.map((g) => (
                <tr key={g.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td data-col="name" className="px-3 py-2.5 font-medium">
                    {g.name}
                  </td>
                  <td data-col="discount" className="px-3 py-2.5 text-right tabular-nums">
                    {percent2(g.discountBp)}
                  </td>
                  <td data-col="customers" className="px-3 py-2.5 text-right tabular-nums">
                    {g.customerCount}
                  </td>
                  {canManage && (
                    <td className="px-3 py-2 print:hidden">
                      <div className="flex flex-wrap gap-1.5">
                        <GroupDialog
                          mode="edit"
                          id={g.id}
                          expectedUpdatedAt={g.updatedAt}
                          initial={{ name: g.name, discountPercent: formatPercentBp(g.discountBp) }}
                        />
                        <DeleteButton
                          id={g.id}
                          name={g.name}
                          endpoint={`/api/v1/customer-groups/${g.id}`}
                          confirmText={t("groups.deleteConfirm", { name: g.name })}
                          afterHref="/customer-groups?deleted=1"
                        />
                      </div>
                    </td>
                  )}
                </tr>
              ))}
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
