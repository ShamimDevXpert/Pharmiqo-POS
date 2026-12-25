import { StockReportQuery } from "@/lib/validation/stock-views";
import { stockReport } from "@/server/domain/stock-views";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock/report — D51: stock per product and location (stock.view). */
export const GET = apiRoute({ permission: "stock.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await stockReport(ctx, StockReportQuery.parse(params)));
});
