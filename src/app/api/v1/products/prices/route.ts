import { PriceUpdateInput } from "@/lib/validation/products";
import { updateProductPrices } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** PUT /api/v1/products/prices — Update Price: all-or-nothing save of up to 100 products. */
export const PUT = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const input = PriceUpdateInput.parse(await request.json());
  return Response.json(await updateProductPrices(ctx, input));
});
