import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { OpeningStockForm } from "@/components/stock/opening-stock-form";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { productLabel } from "@/lib/products";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { canViewProducts, getProduct } from "@/server/domain/products";

export const metadata: Metadata = { title: "Add opening stock" };
export const dynamic = "force-dynamic";

/** D01 §4.6 "Add opening stock". No reference shows the form; the layout is Pharmiqo's own. */
export default async function OpeningStockPage(props: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaff();
  if (!ctx.permissions.has("stock.opening") || !canViewProducts(ctx)) return <Forbidden />;
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const p = await getProduct(ctx, id).catch((err: unknown) => {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  });
  const note = "rounded-lg border border-line bg-white px-4 py-3 text-sm text-muted";
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Link
        href={`/products/${p.id}`}
        className="flex items-center gap-1.5 text-sm text-blue-700 hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {productLabel(p)}
      </Link>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("stock.opening.title")}</h1>
        <p className="text-sm text-muted">
          {productLabel(p)} · {p.sku}
        </p>
      </div>
      {!p.isActive ? (
        <p className={note}>{t("stock.opening.inactive")}</p>
      ) : ctx.branches.length === 0 ? (
        <p className={note}>{t("stock.opening.noBranch")}</p>
      ) : (
        <OpeningStockForm
          productId={p.id}
          unitShortName={p.unitShortName}
          defaultCost={
            p.purchasePrice === null
              ? ""
              : formatTaka(p.purchasePrice, { symbol: false }).replaceAll(",", "")
          }
          branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))}
          defaultBranchId={(ctx.currentBranch ?? ctx.branches[0]!).id}
        />
      )}
    </div>
  );
}
