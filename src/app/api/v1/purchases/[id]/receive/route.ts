import { ReceivePurchaseInput } from "@/lib/validation/purchases";
import { receivePurchase } from "@/server/domain/purchases";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/purchases/{id}/receive — post an Ordered purchase as saved (purchases.manage):
 * its stock becomes available and it can no longer be changed. A second call answers 409.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Purchase not found.");
    const { expectedUpdatedAt } = ReceivePurchaseInput.parse(await request.json());
    return Response.json(await receivePurchase(ctx, id, expectedUpdatedAt));
  },
);
