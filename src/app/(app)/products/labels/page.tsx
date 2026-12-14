import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { LabelPicker } from "@/components/products/label-picker";
import { t } from "@/lib/i18n";
import { parseLabelRequest } from "@/lib/labels";
import { requireStaff } from "@/server/auth/page-guard";
import { canViewProducts, productsForLabels } from "@/server/domain/products";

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
  // Coming back from the preview ("Change labels") restores the same request.
  const { request } = parseLabelRequest(flat);
  const products = await productsForLabels(
    ctx,
    request.items.map((i) => i.id),
  );
  const quantity = new Map(request.items.map((i) => [i.id, i.quantity]));

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold text-navy">{t("labels.title")}</h1>
        <p className="text-sm text-muted">{t("labels.subtitle")}</p>
      </div>
      <LabelPicker
        initialRows={products.map((p) => ({
          product: p,
          quantity: String(quantity.get(p.id) ?? 1),
        }))}
        initialLayout={request.layout}
        initialFields={request.fields}
        initialStart={request.start}
      />
    </div>
  );
}
