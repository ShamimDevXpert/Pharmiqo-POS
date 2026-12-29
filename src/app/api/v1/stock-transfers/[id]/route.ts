import { UpdateTransferInput } from "@/lib/validation/stock-documents";
import { getTransfer, updateTransfer } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock-transfers/{id} — one with its lines (transfers.view). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getTransfer(ctx, idOr404(params.id, "Stock transfer not found."))),
);

/** PATCH /api/v1/stock-transfers/{id} — change a pending one; `version` is the one last read. */
export const PATCH = apiRoute<{ id: string }>(
  { permission: "transfers.create" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Stock transfer not found.");
    return Response.json(
      await updateTransfer(ctx, id, UpdateTransferInput.parse(await request.json())),
    );
  },
);
