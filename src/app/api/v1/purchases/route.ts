import { PurchaseInput, PurchaseListQuery } from "@/lib/validation/purchases";
import { IdempotencyKey } from "@/lib/validation/stock";
import { createPurchase, listPurchases } from "@/server/domain/purchases";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchases — V01 0:48 list (purchases.view), within the caller's branches. */
export const GET = apiRoute({ permission: "purchases.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listPurchases(ctx, PurchaseListQuery.parse(params)));
});

/**
 * POST /api/v1/purchases — D01 §5.1 (purchases.manage). Needs an `Idempotency-Key` header; a
 * retry with the same key answers 200 with the first result. Totals are computed here.
 */
export const POST = apiRoute({ permission: "purchases.manage" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = PurchaseInput.parse(await request.json());
  const { result, replayed } = await createPurchase(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
