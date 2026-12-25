import { addedOn } from "@/lib/contacts";
import { BARCODE_TYPE_LABELS } from "@/lib/barcode";
import { formatTaka } from "@/lib/money";
import { ProductListQuery } from "@/lib/validation/products";
import { listProducts } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

/** GET /api/v1/products/export?format=csv|xlsx — same search, status and sort as the list, all pages. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = ProductListQuery.parse(params);
  const { items } = await listProducts(ctx, q, { all: true });
  const format = exportFormat(request.url);
  const cost = ctx.permissions.has("catalog.manage");
  const money = (v: number | null) =>
    v === null ? "" : format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false });
  return exportResponse(
    format,
    "products",
    "Products",
    [
      "Product",
      "Generic Name",
      "Strength",
      "SKU",
      "Barcode Type",
      "Other Barcodes",
      "Category",
      "Brand",
      "Unit",
      "Pack Sizes",
      ...(cost ? ["Unit Purchase Price"] : []),
      "Selling Price",
      "Alert Quantity",
      "Shelf / Rack",
      "Status",
      "Added On",
    ],
    items.map((p) => [
      p.name,
      p.genericName,
      p.strength,
      p.sku, // text: keeps leading zeros
      BARCODE_TYPE_LABELS[p.barcodeType],
      p.barcodes.join(", "),
      p.categoryName,
      p.brandName,
      p.unitName,
      p.packs.map((k) => `${k.unitName} = ${k.quantity}`).join(", "),
      ...(cost ? [money(p.purchasePrice)] : []),
      money(p.sellingPrice),
      p.alertQuantity,
      p.rackLocation,
      p.isActive ? "Active" : "Inactive",
      addedOn(p.createdAt),
    ]),
  );
});
