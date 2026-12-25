import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { PriceEditor } from "@/components/products/price-editor";
import { FilterCarry, ProductFilters } from "@/components/products/product-filters";
import { PageSizeSelect } from "@/components/ui/page-size-select";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { productLabel } from "@/lib/products";
import { ProductListQuery } from "@/lib/validation/products";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listProducts, productFormOptions } from "@/server/domain/products";

export const metadata: Metadata = { title: "Update Price" };
export const dynamic = "force-dynamic";

const BASE = "/products/update-price";

/**
 * S04 "Update Price". No reference shows this screen, so the layout is Pharmiqo's own: the product
 * list's search and filters above an editable price table that is saved in one transaction.
 */
export default async function UpdatePricePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaffWith("catalog.manage");
  if (!ctx) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const parsed = ProductListQuery.safeParse(flat);
  const q = parsed.success ? parsed.data : ProductListQuery.parse({});
  const [data, options] = await Promise.all([listProducts(ctx, q), productFormOptions(ctx)]);
  const saved = typeof flat.saved === "string" && /^\d{1,3}$/.test(flat.saved) ? flat.saved : null;
  const money = (v: number | null) => (v === null ? "" : formatTaka(v, { symbol: false }));
  const rows = data.items.map((p) => ({
    id: p.id,
    label: productLabel(p),
    genericName: p.genericName,
    sku: p.sku,
    unitShortName: p.unitShortName,
    updatedAt: p.updatedAt,
    purchasePrice: money(p.purchasePrice),
    sellingPrice: money(p.sellingPrice),
  }));

  const defaults = ProductListQuery.parse({}) as Record<string, unknown>;
  const link = (over: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...q, ...over })) {
      if (v !== "" && v !== defaults[k]) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `${BASE}?${s}` : BASE;
  };
  const from = data.total === 0 ? 0 : (q.page - 1) * q.pageSize + 1;
  const to = Math.min(q.page * q.pageSize, data.total);
  const pages = Math.max(1, Math.ceil(data.total / q.pageSize));
  const pageBtn = "h-9 rounded-md border border-line px-3 leading-9";
  const pageOff = `${pageBtn} bg-slate-50 text-slate-500`;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("prices.title")}</h1>
        <p className="text-sm text-muted">{t("prices.subtitle")}</p>
      </div>
      {saved !== null && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          {t("prices.saved", { n: saved })}
        </p>
      )}
      <ProductFilters
        action={BASE}
        q={q}
        categories={options.categories}
        brands={options.brands}
        units={options.units.filter((u) => !u.baseUnitId)}
      />
      <section className="rounded-xl border border-line border-t-4 border-t-brand-blue bg-white p-4 shadow-sm sm:p-5">
        <h2 className="text-lg font-semibold text-navy">{t("prices.heading")}</h2>
        <p className="mt-1 text-xs text-muted">{t("prices.hint")}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <PageSizeSelect value={q.pageSize} />
          <form action={BASE} className="flex flex-1 flex-wrap justify-end gap-2" role="search">
            <FilterCarry q={q} />
            <label className="sr-only" htmlFor="prices-q">
              {t("common.search")}
            </label>
            <input
              id="prices-q"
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
        <div className="mt-4">
          {/* Re-keyed on the loaded data so saved prices and new timestamps replace the edits. */}
          <PriceEditor key={rows.map((r) => `${r.id}:${r.updatedAt}`).join("|")} rows={rows} />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <p className="text-muted">
            {t("common.showing", { from: String(from), to: String(to), total: String(data.total) })}
          </p>
          <nav aria-label="Pagination" className="flex items-center gap-1">
            {q.page > 1 ? (
              <Link href={link({ page: q.page - 1 })} className={pageBtn}>
                {t("common.previous")}
              </Link>
            ) : (
              <span aria-disabled="true" className={pageOff}>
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
              <span aria-disabled="true" className={pageOff}>
                {t("common.next")}
              </span>
            )}
          </nav>
        </div>
      </section>
    </div>
  );
}
