import { PosProductQuery } from "@/lib/validation/sales";
import { posProducts } from "@/server/domain/pos";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/pos/products?q=&category=&brand=&limit= — products for the counter with the
 * stock that can be sold at the caller's open register (pos.sell). Never returns a cost.
 */
export const GET = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await posProducts(ctx, PosProductQuery.parse(params)));
});
