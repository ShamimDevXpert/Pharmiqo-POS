import { StockExpiryQuery } from "@/lib/validation/stock-views";
import { stockExpiry } from "@/server/domain/stock-views";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock/expiry — D52: batches that hold stock, by expiry (stock.view). */
export const GET = apiRoute({ permission: "stock.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await stockExpiry(ctx, StockExpiryQuery.parse(params)));
});
