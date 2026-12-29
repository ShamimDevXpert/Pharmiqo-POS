import { LotSearchQuery } from "@/lib/validation/stock-documents";
import { searchLots } from "@/server/domain/stock-lots";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/stock/lots?branchId=&use=transfer|increase|decrease&q=&expired=1 — lots of one location
 * for a transfer (transfers.create) or an adjustment (adjustments.create).
 */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const q = LotSearchQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await searchLots(ctx, q));
});
