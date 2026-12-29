import { UpdateAdjustmentInput } from "@/lib/validation/stock-documents";
import { getAdjustment, updateAdjustment } from "@/server/domain/stock-adjustments";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock-adjustments/{id} — one with its lines (adjustments.view). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getAdjustment(ctx, idOr404(params.id, "Stock adjustment not found."))),
);

/** PATCH /api/v1/stock-adjustments/{id} — change a pending one; `version` is the one last read. */
export const PATCH = apiRoute<{ id: string }>(
  { permission: "adjustments.create" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Stock adjustment not found.");
    return Response.json(
      await updateAdjustment(ctx, id, UpdateAdjustmentInput.parse(await request.json())),
    );
  },
);
