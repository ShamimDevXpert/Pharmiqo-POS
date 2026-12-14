import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Filter,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { ColumnVisibility } from "@/components/ui/column-visibility";
import { DeleteButton } from "@/components/ui/delete-button";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { PrintButton } from "@/components/ui/print-button";
import { StatusButton } from "@/components/users/status-button";
import { addedOn } from "@/lib/contacts";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { productLabel } from "@/lib/products";
import { ProductListQuery } from "@/lib/validation/products";
import { requireStaff } from "@/server/auth/page-guard";
import { canViewProducts, listProducts } from "@/server/domain/products";

export const metadata: Metadata = { title: "Products" };
export const dynamic = "force-dynamic";

type Col = {
  key: string;
  labelKey: MessageKey;
  sort: ProductListQuery["sort"] | null;
  money?: boolean;
  costOnly?: boolean;
};
const ALL_COLUMNS: Col[] = [
  { key: "name", labelKey: "products.col.name", sort: "name" },
  { key: "sku", labelKey: "products.col.sku", sort: "sku" },
  { key: "category", labelKey: "products.col.category", sort: "category" },
  { key: "brand", labelKey: "products.col.brand", sort: "brand" },
  { key: "unit", labelKey: "products.col.unit", sort: null },
  {
    key: "purchasePrice",
    labelKey: "products.col.purchasePrice",
    sort: "purchasePrice",
    money: true,
    costOnly: true,
  },
  { key: "sellingPrice", labelKey: "products.col.sellingPrice", sort: "sellingPrice", money: true },
  { key: "status", labelKey: "products.col.status", sort: null },
  { key: "added", labelKey: "products.col.added", sort: "added" },
];

/** V01 0:24 product list. Stock columns and the Stock Report tab arrive with the stock ledger (M04). */
export default async function ProductsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  if (!canViewProducts(ctx)) return <Forbidden />;
  const canManage = ctx.permissions.has("catalog.manage");
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = ProductListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : ProductListQuery.parse({});
  const data = await listProducts(ctx, q);
  const COLUMNS = ALL_COLUMNS.filter((c) => canManage || !c.costOnly);
  const notice = flat.deleted ? t("products.deleted") : null;

  const defaults = ProductListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/products?${s}` : "/products";
  };
  const exportHref = (format: "csv" | "xlsx") => {
    const p = new URLSearchParams({ format, sort: q.sort, dir: q.dir, status: q.status });
    if (q.q) p.set("q", q.q);
    return `/api/v1/products/export?${p.toString()}`;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const toolBtn =
    "flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50";

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("products.title")}</h1>
        <p className="text-sm text-muted">{t("products.subtitle")}</p>
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}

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
          action="/products"
          className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <input type="hidden" name="pageSize" value={q.pageSize} />
          {q.q && <input type="hidden" name="q" value={q.q} />}
          <div>
            <label htmlFor="products-status" className="mb-1 block text-sm font-semibold">
              {t("contacts.filter.status")}
            </label>
            <select
              id="products-status"
              name="status"
              defaultValue={q.status}
              className="h-10 w-full rounded-md border border-line bg-white px-3 text-sm"
            >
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

      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5 print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-navy">{t("products.all")}</h2>
          {canManage && (
            <Link
              href="/products/new"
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
              tableId="products-table"
              columns={COLUMNS.map((c) => ({ key: c.key, label: t(c.labelKey) }))}
            />
          </div>
          <form
            action="/products"
            className="flex basis-full flex-wrap justify-end gap-2 2xl:flex-1 2xl:basis-auto"
            role="search"
          >
            <input type="hidden" name="pageSize" value={q.pageSize} />
            {q.status !== "all" && <input type="hidden" name="status" value={q.status} />}
            <label className="sr-only" htmlFor="products-q">
              {t("common.search")}
            </label>
            <input
              id="products-q"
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

        <div id="products-table" className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[1100px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th scope="col" className="px-3 py-2.5 font-semibold print:hidden">
                  {t("common.actions")}
                </th>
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
                const label = productLabel(p);
                const cells: Record<string, React.ReactNode> = {
                  name: (
                    <>
                      <span className="font-medium">{label}</span>
                      {p.genericName && (
                        <span className="block text-xs text-muted">{p.genericName}</span>
                      )}
                    </>
                  ),
                  sku: <span className="whitespace-nowrap tabular-nums">{p.sku}</span>,
                  category: p.categoryName,
                  brand: p.brandName,
                  unit: (
                    <>
                      {p.unitName}
                      {p.packs.length > 0 && (
                        <span className="block text-xs text-muted">
                          {p.packs.map((k) => `${k.unitName} = ${k.quantity}`).join(", ")}
                        </span>
                      )}
                    </>
                  ),
                  purchasePrice: p.purchasePrice === null ? "" : formatTaka(p.purchasePrice),
                  sellingPrice: formatTaka(p.sellingPrice),
                  status: (
                    <span
                      className={`rounded px-1.5 py-0.5 text-xs font-semibold ${p.isActive ? "bg-emerald-50 text-emerald-800" : "bg-slate-200 text-slate-700"}`}
                    >
                      {p.isActive ? t("contacts.status.active") : t("contacts.status.inactive")}
                    </span>
                  ),
                  added: <span className="tabular-nums">{addedOn(p.createdAt)}</span>,
                };
                return (
                  <tr key={p.id} className="border-b border-line/70 odd:bg-slate-50/60">
                    <td className="px-3 py-2 align-top print:hidden">
                      <div className="flex flex-nowrap gap-1.5 whitespace-nowrap">
                        <Link
                          href={`/products/${p.id}`}
                          aria-label={`${t("common.view")} ${label}`}
                          className="h-8 rounded-md bg-slate-600 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-slate-700"
                        >
                          {t("common.view")}
                        </Link>
                        {canManage && (
                          <Link
                            href={`/products/${p.id}/edit`}
                            aria-label={`${t("common.edit")} ${label}`}
                            className="h-8 rounded-md bg-blue-700 px-2.5 text-xs leading-8 font-semibold text-white hover:bg-blue-800"
                          >
                            {t("common.edit")}
                          </Link>
                        )}
                        {canManage && (
                          <StatusButton
                            id={p.id}
                            name={label}
                            active={p.isActive}
                            updatedAt={p.updatedAt}
                            endpoint={`/api/v1/products/${p.id}/status`}
                            offLabel={t("contacts.deactivate")}
                            onLabel={t("contacts.activate")}
                            confirmText={t("products.deactivateConfirm", { name: label })}
                          />
                        )}
                        {canManage && (
                          <DeleteButton
                            id={p.id}
                            name={label}
                            endpoint={`/api/v1/products/${p.id}`}
                            confirmText={t("products.deleteConfirm", { name: label })}
                            afterHref="/products?deleted=1"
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
