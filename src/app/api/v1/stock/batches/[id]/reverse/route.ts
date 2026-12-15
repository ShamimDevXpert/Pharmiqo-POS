import { reverseOpeningStock } from "@/server/domain/stock";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/stock/batches/{id}/reverse — undo untouched opening stock (stock.opening, D37). */
export const POST = apiRoute<{ id: string }>(
  { permission: "stock.opening" },
  async ({ ctx, params }) => {
    await reverseOpeningStock(ctx, idOr404(params.id, "Stock entry not found."));
    return new Response(null, { status: 204 });
  },
);
