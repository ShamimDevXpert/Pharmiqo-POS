import { parseProductInput, ProductListQuery } from "@/lib/validation/products";
import { createProduct, listProducts } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/products — list (products.view or catalog.manage; cost only for catalog.manage). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listProducts(ctx, ProductListQuery.parse(params)));
});

/** POST /api/v1/products — add a product (D01 §4.3). Needs catalog.manage. */
export const POST = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const input = parseProductInput(await request.json());
  return Response.json(await createProduct(ctx, input), { status: 201 });
});
