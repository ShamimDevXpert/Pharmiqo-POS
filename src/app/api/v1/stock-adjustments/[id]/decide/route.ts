import { IdempotencyKey } from "@/lib/validation/stock";
import { DecideAdjustmentInput } from "@/lib/validation/stock-documents";
import { decideAdjustment } from "@/server/domain/stock-adjustments";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** POST /api/v1/stock-adjustments/{id}/decide — approve or reject (adjustments.approve), or withdraw one's own. Needs an `Idempotency-Key`. */
export const POST = apiRoute<{ id: string }>({}, async ({ request, ctx, params }) => {
  const id = idOr404(params.id, "Stock adjustment not found.");
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = DecideAdjustmentInput.parse(await request.json());
  const { result, replayed } = await decideAdjustment(ctx, id, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
