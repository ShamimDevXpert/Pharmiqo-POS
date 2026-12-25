import { ProductSearchQuery } from "@/lib/validation/products";
import { searchProducts } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/products/search?q=&limit= — picker search over active products
 * (products.view or catalog.manage). Never returns the purchase price.
 */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await searchProducts(ctx, ProductSearchQuery.parse(params)));
});
