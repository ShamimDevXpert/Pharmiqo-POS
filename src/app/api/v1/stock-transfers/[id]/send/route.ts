import { IdempotencyKey } from "@/lib/validation/stock";
import { VersionInput } from "@/lib/validation/stock-documents";
import { sendTransfer } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/stock-transfers/{id}/send — the units leave the first location (transfers.create). Needs an `Idempotency-Key`. */
export const POST = apiRoute<{ id: string }>(
  { permission: "transfers.create" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Stock transfer not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = VersionInput.parse(await request.json());
    const { result, replayed } = await sendTransfer(ctx, id, input.version, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
