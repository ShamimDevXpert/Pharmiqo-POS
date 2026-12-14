import { ReturnSettlementInput } from "@/lib/validation/purchase-returns";
import { IdempotencyKey } from "@/lib/validation/stock";
import { settleReturn } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/purchase-returns/{id}/settlements — a refund received from the supplier, or an
 * adjustment against the parent purchase's due (purchases.pay). Needs an `Idempotency-Key`.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.pay" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Purchase return not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = ReturnSettlementInput.parse(await request.json());
    const { result, replayed } = await settleReturn(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
