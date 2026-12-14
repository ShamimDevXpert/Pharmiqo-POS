import { ReversePaymentInput } from "@/lib/validation/payments";
import { reversePayment } from "@/server/domain/supplier-payments";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/supplier-payments/{id}/reverse — undo a payment with an opposite entry
 * (purchases.pay). The payment itself is never changed or deleted. A second call answers 409.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.pay" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Payment not found.");
    const { reason } = ReversePaymentInput.parse(await request.json());
    return Response.json(await reversePayment(ctx, id, reason), { status: 201 });
  },
);
