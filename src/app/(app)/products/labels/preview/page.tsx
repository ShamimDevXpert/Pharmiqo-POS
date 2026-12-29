import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { LabelSheets, type LabelArt } from "@/components/products/label-sheets";
import { PrintButton } from "@/components/ui/print-button";
import { barcodeModules, barRuns, symbolWidth } from "@/lib/barcode-bars";
import { t } from "@/lib/i18n";
import {
  barcodeFit,
  labelBatchLine,
  LABEL_LAYOUTS,
  labelRequestQuery,
  pagesNeeded,
  parseLabelRequest,
  type LabelLayoutId,
} from "@/lib/labels";
import { formatTaka } from "@/lib/money";
import { productLabel } from "@/lib/products";
import { requireStaff } from "@/server/auth/page-guard";
import { labelSetup } from "@/server/domain/label-layouts";
import { batchesForLabels, canViewProducts, productsForLabels } from "@/server/domain/products";

export const metadata: Metadata = { title: "Label preview" };
export const dynamic = "force-dynamic";

/**
 * D01 §4.7 "Preview, check and print". No reference shows the preview, so the layout is Pharmiqo's
 * own: the stickers at real size, printed by the browser on the page size of the chosen stock.
 */
export default async function LabelPreviewPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  if (!canViewProducts(ctx)) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const setup = await labelSetup(ctx.organization.id);
  const { request, problems } = parseLabelRequest(flat, setup);
  const own = setup.own.find((s) => s.id === request.layout);
  const layoutId = request.layout as LabelLayoutId;
  const layout = own?.layout ?? LABEL_LAYOUTS[layoutId];
  const [products, batches] = await Promise.all([
    productsForLabels(ctx, [...new Set(request.items.map((i) => i.id))]),
    batchesForLabels(
      ctx,
      request.items.flatMap((i) => i.batchId ?? []),
    ),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));
  const batchById = new Map(batches.map((b) => [b.id, b]));

  const arts: LabelArt[] = [];
  const dense = new Set<string>();
  const unencodable = new Set<string>();
  let skipped = false;
  let batchGone = false;
  for (const item of request.items) {
    const p = productById.get(item.id);
    if (!p) {
      skipped = true;
      continue;
    }
    const name = productLabel(p);
    let modules: string;
    try {
      modules = barcodeModules(p.barcodeType, p.sku);
    } catch {
      unencodable.add(name);
      continue;
    }
    // A batch must be this product's own (D54); otherwise the labels print without it.
    const found = item.batchId ? batchById.get(item.batchId) : undefined;
    const batch = found?.productId === p.id ? found : undefined;
    if (item.batchId && !batch) batchGone = true;
    const widthModules = symbolWidth(modules);
    const fit = barcodeFit(layout, widthModules);
    if (fit.tooDense) dense.add(name);
    arts.push({
      id: p.id,
      batchId: batch?.id,
      batchLine: labelBatchLine(request.fields, batch),
      name,
      sku: p.sku,
      price: formatTaka(p.sellingPrice),
      path: barRuns(modules)
        .map((r) => `M${r.x} 0h${r.width}v10h-${r.width}z`)
        .join(""),
      widthModules,
      widthMm: fit.widthMm,
      quantity: item.quantity,
    });
  }
  const kept = {
    ...request,
    items: arts.map((a) => ({
      id: a.id,
      quantity: a.quantity,
      ...(a.batchId ? { batchId: a.batchId } : {}),
    })),
  };
  const total = arts.reduce((n, a) => n + a.quantity, 0);
  const pages = pagesNeeded(layout, total, request.start);
  const query = labelRequestQuery(kept, setup.preset);
  const back = query ? `/products/labels?${query}` : "/products/labels";
  const paper =
    layout.kind === "sheet"
      ? "A4"
      : t("labels.paper.roll", { w: String(layout.pageW), h: String(layout.pageH) });
  const note = "rounded-lg border px-4 py-3 text-sm";
  const warn = `${note} border-amber-300 bg-amber-50 text-amber-950`;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      {/* Page size of the chosen stock; in print only the stickers remain. */}
      <style>{`
        @page { size: ${layout.pageW}mm ${layout.pageH}mm; margin: 0; }
        @media print {
          html, body { background: #fff !important; }
          footer { display: none !important; }
          .label-pages { display: block !important; overflow: visible !important; padding: 0 !important; background: #fff !important; border-radius: 0 !important; }
          .label-page { box-shadow: none !important; break-after: page; break-inside: avoid; }
          .label-page:last-child { break-after: auto; }
          .label-cell { outline: none !important; }
        }
      `}</style>
      <div className="flex flex-col gap-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h1 className="text-2xl font-semibold text-navy">{t("labels.preview.title")}</h1>
            <p className="text-sm text-muted">
              {layout.kind === "sheet"
                ? t("labels.total.sheet", { labels: String(total), pages: String(pages) })
                : t("labels.total.roll", { labels: String(total) })}
              {" · "}
              {own?.name ?? t(`labels.layout.${layoutId}`)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href={back}
              className="flex h-9 items-center gap-1.5 rounded-md border border-line bg-white px-3 text-sm hover:bg-slate-50"
            >
              <ArrowLeft aria-hidden className="size-4" />
              {t("labels.preview.change")}
            </Link>
            {total > 0 && <PrintButton />}
          </div>
        </div>
        {(problems.length > 0 || skipped) && (
          <p role="status" className={warn}>
            {skipped && `${t("labels.preview.skipped")} `}
            {problems.length > 0 && t("labels.preview.adjusted")}
          </p>
        )}
        {batchGone && (
          <p role="status" className={warn}>
            {t("labels.preview.batchGone")}
          </p>
        )}
        {unencodable.size > 0 && (
          <p role="status" className={warn}>
            {t("labels.preview.unencodable", { names: [...unencodable].join(", ") })}
          </p>
        )}
        {dense.size > 0 && (
          <p role="status" className={warn}>
            {t("labels.preview.dense", { names: [...dense].join(", ") })}
          </p>
        )}
        {total > 0 ? (
          <p className={`${note} border-line bg-white text-muted`}>
            {t("labels.preview.scale", { size: paper })}
          </p>
        ) : (
          <p className={`${note} border-line bg-white text-muted`}>{t("labels.preview.empty")}</p>
        )}
      </div>
      {total > 0 && (
        <LabelSheets
          layout={layout}
          arts={arts}
          fields={request.fields}
          business={ctx.organization.name}
          start={request.start}
        />
      )}
    </div>
  );
}
