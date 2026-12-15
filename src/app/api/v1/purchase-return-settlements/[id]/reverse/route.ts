import { ReversePaymentInput } from "@/lib/validation/payments";
import { reverseSettlement } from "@/server/domain/purchase-returns";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/purchase-return-settlements/{id}/reverse — undo a refund or an adjustment with
 * an opposite entry (purchases.pay); an adjustment is undone on the purchase too.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.pay" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Entry not found.");
    const { reason } = ReversePaymentInput.parse(await request.json());
    return Response.json(await reverseSettlement(ctx, id, reason), { status: 201 });
  },
);
