import { returnable } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchases/{id}/returnable — what of a received purchase can still go back. */
export const GET = apiRoute<{ id: string }>(
  { permission: "purchases.view" },
  async ({ ctx, params }) =>
    Response.json(await returnable(ctx, idOr404(params.id, "Purchase not found."))),
);
