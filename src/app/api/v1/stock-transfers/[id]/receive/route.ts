import { IdempotencyKey } from "@/lib/validation/stock";
import { ReceiveTransferInput } from "@/lib/validation/stock-documents";
import { receiveTransfer } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/stock-transfers/{id}/receive — what arrived enters the second location (transfers.receive). Needs an `Idempotency-Key`. */
export const POST = apiRoute<{ id: string }>(
  { permission: "transfers.receive" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Stock transfer not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = ReceiveTransferInput.parse(await request.json());
    const { result, replayed } = await receiveTransfer(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
