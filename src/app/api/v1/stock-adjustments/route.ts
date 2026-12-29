import { IdempotencyKey } from "@/lib/validation/stock";
import { AdjustmentInput, AdjustmentListQuery } from "@/lib/validation/stock-documents";
import { createAdjustment, listAdjustments } from "@/server/domain/stock-adjustments";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock-adjustments — adjustments of the caller's locations (adjustments.view). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const q = AdjustmentListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listAdjustments(ctx, q));
});

/** POST /api/v1/stock-adjustments — add one (adjustments.create). Needs an `Idempotency-Key` header. */
export const POST = apiRoute({ permission: "adjustments.create" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = AdjustmentInput.parse(await request.json());
  const { result, replayed } = await createAdjustment(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
