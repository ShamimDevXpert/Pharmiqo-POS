import { PurchaseReturnInput, PurchaseReturnListQuery } from "@/lib/validation/purchase-returns";
import { IdempotencyKey } from "@/lib/validation/stock";
import { createReturn, listReturns } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchase-returns — V01 0:51 list (purchases.view), within the caller's branches. */
export const GET = apiRoute({ permission: "purchases.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listReturns(ctx, PurchaseReturnListQuery.parse(params)));
});

/**
 * POST /api/v1/purchase-returns — D01 §5.6 (purchases.return). Needs an `Idempotency-Key`
 * header. The stock leaves in the same transaction; a posted return is never changed.
 */
export const POST = apiRoute({ permission: "purchases.return" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = PurchaseReturnInput.parse(await request.json());
  const { result, replayed } = await createReturn(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
