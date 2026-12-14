import { ArrowDown, ArrowUp, ArrowUpDown, FileSpreadsheet, FileText, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NamedDialog, type NamedField } from "@/components/catalog/named-dialog";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { t, type MessageKey } from "@/lib/i18n";
import { CategoryListQuery } from "@/lib/validation/catalog";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listCategories } from "@/server/domain/categories";

export const metadata: Metadata = { title: "Categories" };
export const dynamic = "force-dynamic";

const COLUMNS: { key: string; labelKey: MessageKey; sort: CategoryListQuery["sort"] | null }[] = [
  { key: "name", labelKey: "categories.col.name", sort: "name" },
  { key: "code", labelKey: "categories.col.code", sort: "code" },
  { key: "description", labelKey: "categories.col.description", sort: null },
];

export default async function CategoriesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("catalog.manage");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = CategoryListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : CategoryListQuery.parse({});
  const data = await listCategories(ctx, q);
  const fields: NamedField[] = [
    { key: "name", label: t("categories.field.name"), required: true, max: 80 },
    {
      key: "code",
      label: t("categories.field.code"),
      max: 30,
      hint: t("categories.field.codeHint"),
    },
    { key: "description", label: t("categories.field.description"), max: 255, multiline: true },
  ];
  // catalog.manage is required to open this page, so every viewer can manage.
  const canManage = true;
  const notice =
    flat.saved === "created"
      ? t("categories.created")
      : flat.saved === "updated"
        ? t("categories.saved")
        : flat.deleted
          ? t("categories.deleted")
          : null;

  const defaults = CategoryListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/categories?${s}` : "/categories";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir });
    if (q.q) p.set("q", q.q);
    return `/api/v1/categories/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <h1 className="text-2xl font-semibold text-navy">{t("categories.title")}</h1>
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
          <h2 className="text-lg font-semibold text-navy">{t("categories.all")}</h2>
          <NamedDialog
            mode="create"
            endpoint="/api/v1/categories"
            listHref="/categories"
            title={t("categories.addTitle")}
            staleText={t("categories.stale")}
            fields={fields}
          />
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
              tableId="categories-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/categories"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            <label className="sr-only" htmlFor="categories-q">
              {t("common.search")}
            </label>
            <input
              id="categories-q"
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

        <div id="categories-table" className="mt-4 overflow-x-auto">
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
              {data.items.map((r) => (
                <tr key={r.id} className="border-b border-line/70 odd:bg-slate-50/60">
                  <td data-col="name" className="px-3 py-2.5 font-medium">
                    {r.name}
                  </td>
                  <td data-col="code" className="px-3 py-2.5">
                    {r.code}
                  </td>
                  <td data-col="description" className="px-3 py-2.5">
                    {r.description}
                  </td>
                  {canManage && (
                    <td className="px-3 py-2 print:hidden">
                      <div className="flex flex-wrap gap-1.5">
                        <NamedDialog
                          mode="edit"
                          endpoint="/api/v1/categories"
                          listHref="/categories"
                          title={t("categories.editTitle")}
                          staleText={t("categories.stale")}
                          fields={fields}
                          id={r.id}
                          name={r.name}
                          expectedUpdatedAt={r.updatedAt}
                          initial={{
                            name: r.name,
                            code: r.code ?? "",
                            description: r.description ?? "",
                          }}
                        />
                        <DeleteButton
                          id={r.id}
                          name={r.name}
                          endpoint={`/api/v1/categories/${r.id}`}
                          confirmText={t("categories.deleteConfirm", { name: r.name })}
                          afterHref="/categories?deleted=1"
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
