import { formatDisplayDate } from "@/lib/dates";
import { formatTaka } from "@/lib/money";
import { StockReportQuery } from "@/lib/validation/stock-views";
import { stockReport } from "@/server/domain/stock-views";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATUS = { out: "Out of stock", low: "Low", ok: "In stock" } as const;

/** GET /api/v1/stock/report/export?format=csv|xlsx — the view's filters and sort, all pages. */
export const GET = apiRoute({ permission: "stock.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const { items, costVisible } = await stockReport(ctx, StockReportQuery.parse(params), {
    all: true,
  });
  const format = exportFormat(request.url);
  const money = (v: number) => (format === "xlsx" ? v / 100 : formatTaka(v, { symbol: false }));
  return exportResponse(
    format,
    "stock-report",
    "Stock Report",
    [
      "Product",
      "SKU",
      "Location",
      "Rack / Row / Position",
      "Category",
      "Brand",
      "Current Stock",
      "Unit",
      "Alert Quantity",
      "Status",
      "Earliest Expiry",
      ...(costVisible ? ["Stock Value"] : []),
    ],
    items.map((r) => [
      r.productName,
      r.sku,
      r.branchName,
      r.position,
      r.categoryName,
      r.brandName,
      r.quantity,
      r.unitShortName,
      r.alertQuantity,
      STATUS[r.status],
      r.nextExpiry ? formatDisplayDate(r.nextExpiry) : null,
      ...(costVisible ? [money(r.value ?? 0)] : []),
    ]),
  );
});
