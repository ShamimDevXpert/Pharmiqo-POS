import { AdvanceRefundInput } from "@/lib/validation/accounts";
import { IdempotencyKey } from "@/lib/validation/stock";
import { refundAdvance } from "@/server/domain/advance-refunds";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/contacts/{id}/advance-refunds — D111 pay advance balance back out of the caller's
 * open cash register (accounts.manage). Needs an `Idempotency-Key` header.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "accounts.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Customer not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = AdvanceRefundInput.parse(await request.json());
    const { result, replayed } = await refundAdvance(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
