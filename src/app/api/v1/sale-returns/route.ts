import { SaleReturnListQuery } from "@/lib/validation/returns";
import { listSaleReturns } from "@/server/domain/sale-returns-list";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/sale-returns — returns of the sales the caller may open (pos.sell or sales.view). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listSaleReturns(ctx, SaleReturnListQuery.parse(params)));
});
