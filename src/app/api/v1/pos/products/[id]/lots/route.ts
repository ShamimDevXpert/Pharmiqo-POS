import { z } from "zod";
import { DomainError } from "@/server/domain/errors";
import { posLots } from "@/server/domain/pos";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/pos/products/{id}/lots — the lots of a product that can be sold today at the
 * caller's open register, first expiry first (D91; pos.sell and sales.lot). Never a cost.
 */
export const GET = apiRoute<{ id: string }>(
  { permission: "sales.lot" },
  async ({ ctx, params }) => {
    if (!z.uuid().safeParse(params.id).success) {
      throw new DomainError(404, "NOT_FOUND", "Product not found.");
    }
    return Response.json(await posLots(ctx, params.id));
  },
);
