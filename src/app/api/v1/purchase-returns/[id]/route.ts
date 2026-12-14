import { getReturn } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchase-returns/{id} — the return, its lines and its refunds (purchases.view). */
export const GET = apiRoute<{ id: string }>(
  { permission: "purchases.view" },
  async ({ ctx, params }) =>
    Response.json(await getReturn(ctx, idOr404(params.id, "Purchase return not found."))),
);
