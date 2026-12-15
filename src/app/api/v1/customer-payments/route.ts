import { CustomerPaymentInput } from "@/lib/validation/sales";
import { IdempotencyKey } from "@/lib/validation/stock";
import { receiveCustomerPayment } from "@/server/domain/customer-payments";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/customer-payments — D85/D86 (pos.sell, open register). Needs an `Idempotency-Key`
 * header. Pays the customer's due sales oldest first (or `saleId` only); the rest is advance.
 */
export const POST = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = CustomerPaymentInput.parse(await request.json());
  const { result, replayed } = await receiveCustomerPayment(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
