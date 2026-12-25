import { formatDisplayDate } from "@/lib/dates";
import { StockExpiryQuery } from "@/lib/validation/stock-views";
import { stockExpiry } from "@/server/domain/stock-views";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

const STATE = { none: "No expiry", expired: "Expired", soon: "Expires soon", ok: "" } as const;

/** GET /api/v1/stock/expiry/export?format=csv|xlsx — the view's filters and sort, all pages. */
export const GET = apiRoute({ permission: "stock.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const { items } = await stockExpiry(ctx, StockExpiryQuery.parse(params), { all: true });
  return exportResponse(
    exportFormat(request.url),
    "stock-expiry",
    "Stock Expiry",
    [
      "Product",
      "SKU",
      "Location",
      "Stock Left",
      "Unit",
      "Lot Number",
      "EXP Date",
      "Days Left",
      "Status",
    ],
    items.map((r) => [
      r.productName,
      r.sku,
      r.branchName,
      r.quantity,
      r.unitShortName,
      r.lotNumber,
      r.expiryDate ? formatDisplayDate(r.expiryDate) : null,
      r.daysLeft,
      STATE[r.expiry],
    ]),
  );
});
