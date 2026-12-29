import { PositionInput } from "@/lib/validation/stock-documents";
import { setPosition } from "@/server/domain/product-positions";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/products/{id}/position — rack, row and position at one location (catalog.manage). */
export const POST = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Product not found.");
    return Response.json(await setPosition(ctx, id, PositionInput.parse(await request.json())));
  },
);
