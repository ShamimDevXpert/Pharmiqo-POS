import { draftCart } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/sale-drafts/{id}/cart — D80: open one's own saved cart in the POS. */
export const GET = apiRoute<{ id: string }>({ permission: "pos.sell" }, async ({ ctx, params }) =>
  Response.json(await draftCart(ctx, idOr404(params.id, "Saved cart not found."))),
);
