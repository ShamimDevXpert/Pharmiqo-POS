import { IdempotencyKey } from "@/lib/validation/stock";
import { CancelTransferInput } from "@/lib/validation/stock-documents";
import { cancelTransfer } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/stock-transfers/{id}/cancel — units on the way go back (transfers.create). Needs an `Idempotency-Key`. */
export const POST = apiRoute<{ id: string }>(
  { permission: "transfers.create" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Stock transfer not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = CancelTransferInput.parse(await request.json());
    const { result, replayed } = await cancelTransfer(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
