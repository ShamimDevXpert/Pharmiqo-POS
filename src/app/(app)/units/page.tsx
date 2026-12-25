import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, FileText, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { UnitDialog } from "@/components/catalog/unit-dialog";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { t, type MessageKey } from "@/lib/i18n";
import { UnitListQuery } from "@/lib/validation/units";
import { requireStaffWith } from "@/server/auth/page-guard";
import { baseUnitOptions, listUnits } from "@/server/domain/units";

export const metadata: Metadata = { title: "Units" };
export const dynamic = "force-dynamic";

const COLUMNS: { key: string; labelKey: MessageKey; sort: UnitListQuery["sort"] | null }[] = [
  { key: "name", labelKey: "units.col.name", sort: "name" },
  { key: "shortName", labelKey: "units.col.shortName", sort: "shortName" },
  { key: "allowDecimal", labelKey: "units.col.allowDecimal", sort: null },
  { key: "multiple", labelKey: "units.col.multiple", sort: null },
];

export default async function UnitsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("catalog.manage");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = UnitListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : UnitListQuery.parse({});
  const [data, baseOptions] = await Promise.all([listUnits(ctx, q), baseUnitOptions(ctx)]);
  // catalog.manage is required to open this page, so every viewer can manage.
  const canManage = true;
  const notice =
    flat.saved === "created"
      ? t("units.created")
      : flat.saved === "updated"
        ? t("units.saved")
        : flat.deleted
          ? t("units.deleted")
          : null;

  const defaults = UnitListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/units?${s}` : "/units";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
    if (q.q) p.set("q", q.q);
    return `/api/v1/units/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">{t("units.title")}</h1>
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
          <h2 className="text-lg font-semibold text-navy">{t("units.all")}</h2>
          <UnitDialog mode="create" baseOptions={baseOptions} />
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
              tableId="units-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/units"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            <label className="sr-only" htmlFor="units-q">
              {t("common.search")}
            </label>
            <input
              id="units-q"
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

        <div id="units-table" className="mt-4 overflow-x-auto">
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
                      className={`px-3 py-2.5 font-semibold `}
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
              {data.items.map((u) => (
                <tr key={u.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td data-col="name" className="px-3 py-2.5 font-medium">
                    {u.name}
                  </td>
                  <td data-col="shortName" className="px-3 py-2.5">
                    {u.shortName}
                  </td>
                  <td data-col="allowDecimal" className="px-3 py-2.5">
                    {u.allowDecimal ? t("common.yes") : t("common.no")}
                  </td>
                  <td data-col="multiple" className="px-3 py-2.5 tabular-nums">
                    {u.baseMultiplier !== null && u.baseUnitShortName
                      ? t("units.equation", {
                          name: u.shortName,
                          n: String(u.baseMultiplier),
                          base: u.baseUnitShortName,
                        })
                      : ""}
                  </td>
                  {canManage && (
                    <td className="px-3 py-2 print:hidden">
                      <div className="flex flex-wrap gap-1.5">
                        <UnitDialog
                          mode="edit"
                          id={u.id}
                          expectedUpdatedAt={u.updatedAt}
                          baseOptions={baseOptions}
                          lockMultiple={u.derivedCount > 0}
                          initial={{
                            name: u.name,
                            shortName: u.shortName,
                            allowDecimal: u.allowDecimal,
                            isMultiple: u.baseUnitId !== null,
                            baseMultiplier:
                              u.baseMultiplier === null ? "" : String(u.baseMultiplier),
                            baseUnitId: u.baseUnitId ?? "",
                          }}
                        />
                        <DeleteButton
                          id={u.id}
                          name={u.name}
                          endpoint={`/api/v1/units/${u.id}`}
                          confirmText={t("units.deleteConfirm", { name: u.name })}
                          afterHref="/units?deleted=1"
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
