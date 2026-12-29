import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { LabelPicker, type BatchOption } from "@/components/products/label-picker";
import { t } from "@/lib/i18n";
import { parseLabelRequest } from "@/lib/labels";
import { requireStaff } from "@/server/auth/page-guard";
import {
  batchesForLabels,
  canViewProducts,
  labelBatchOptions,
  productsForLabels,
} from "@/server/domain/products";
import { labelSetup } from "@/server/domain/label-layouts";
import { canViewStock } from "@/server/domain/stock";

export const metadata: Metadata = { title: "Print Labels" };
export const dynamic = "force-dynamic";

/** V01 0:33 / D01 §4.7 Print Labels: choose products, numbers and the sticker, then preview. */
export default async function PrintLabelsPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await requireStaff();
  if (!canViewProducts(ctx)) return <Forbidden />;
  const raw = await props.searchParams;
  const flat = Object.fromEntries(
    Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
  );
  const setup = await labelSetup(ctx.organization.id);
  // Coming back from the preview ("Change labels") restores the same request.
  const { request, problems } = parseLabelRequest(flat, setup);
  const productIds = [...new Set(request.items.map((i) => i.id))];
  const [products, options, named] = await Promise.all([
    productsForLabels(ctx, productIds),
    labelBatchOptions(ctx, productIds),
    batchesForLabels(
      ctx,
      request.items.flatMap((i) => i.batchId ?? []),
    ),
  ]);
  const byId = new Map(products.map((p) => [p.id, p]));
  // A row's choices: batches in stock, plus the one a link names even when its stock is gone.
  const batches: Record<string, BatchOption[]> = {};
  for (const b of [...options, ...named]) {
    const list = (batches[b.productId] ??= []);
    if (!list.some((x) => x.id === b.id)) list.push(b);
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("labels.title")}</h1>
        <p className="text-sm text-muted">{t("labels.subtitle")}</p>
      </div>
      {problems.length > 0 && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          {t("labels.preview.adjusted")}
        </p>
      )}
      <LabelPicker
        initialRows={request.items.flatMap((i) => {
          const p = byId.get(i.id);
          if (!p) return [];
          const known = i.batchId && batches[p.id]?.some((b) => b.id === i.batchId);
          return [{ product: p, batchId: known ? i.batchId! : "", quantity: String(i.quantity) }];
        })}
        initialBatches={batches}
        canBatch={canViewStock(ctx)}
        setup={setup}
        initialLayout={request.layout}
        initialFields={request.fields}
        initialStart={request.start}
      />
    </div>
  );
}
