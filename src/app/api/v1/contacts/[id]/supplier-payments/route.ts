import { SupplierPaymentInput } from "@/lib/validation/payments";
import { IdempotencyKey } from "@/lib/validation/stock";
import { paySupplier, supplierDue } from "@/server/domain/supplier-payments";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/contacts/{id}/supplier-payments — what is owed to a supplier (purchases.view). */
export const GET = apiRoute<{ id: string }>(
  { permission: "purchases.view" },
  async ({ ctx, params }) =>
    Response.json(await supplierDue(ctx, idOr404(params.id, "Supplier not found."))),
);

/**
 * POST /api/v1/contacts/{id}/supplier-payments — D01 §3.5 pay a supplier (purchases.pay): one
 * amount spread over the unpaid purchases, oldest first. Needs an `Idempotency-Key` header.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "purchases.pay" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Supplier not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = SupplierPaymentInput.parse(await request.json());
    const { result, replayed } = await paySupplier(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
