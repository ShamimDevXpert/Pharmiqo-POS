import { SupplierPaymentInput } from "@/lib/validation/payments";
import { IdempotencyKey } from "@/lib/validation/stock";
import { payPurchase, purchasePayments } from "@/server/domain/supplier-payments";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/purchases/{id}/payments — payments, paid, due and status (purchases.view). */
export const GET = apiRoute<{ id: string }>(
  { permission: "purchases.view" },
  async ({ ctx, params }) =>
    Response.json(await purchasePayments(ctx, idOr404(params.id, "Purchase not found."))),
);

/**
 * POST /api/v1/purchases/{id}/payments — D01 §5.3 add payment (purchases.pay). Needs an
 * `Idempotency-Key` header. Never more than is due; only for a received purchase.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.pay" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Purchase not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = SupplierPaymentInput.parse(await request.json());
    const { result, replayed } = await payPurchase(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
