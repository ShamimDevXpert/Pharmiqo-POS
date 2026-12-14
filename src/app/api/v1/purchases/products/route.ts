import { ProductSearchQuery } from "@/lib/validation/products";
import { searchPurchaseProducts } from "@/server/domain/purchases";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchases/products?q= — product picker of the purchase form (purchases.manage). */
export const GET = apiRoute({ permission: "purchases.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await searchPurchaseProducts(ctx, ProductSearchQuery.parse(params)));
});
