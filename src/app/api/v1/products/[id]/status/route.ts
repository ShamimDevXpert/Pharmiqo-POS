import { ProductStatusInput } from "@/lib/validation/products";
import { setProductActive } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** PUT /api/v1/products/:id/status — { active, expectedUpdatedAt }. */
export const PUT = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Product not found.");
    const input = ProductStatusInput.parse(await request.json());
    return Response.json(await setProductActive(ctx, id, input.active, input.expectedUpdatedAt));
  },
);
