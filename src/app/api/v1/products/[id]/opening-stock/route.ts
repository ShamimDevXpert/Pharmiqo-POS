import { IdempotencyKey, OpeningStockInput } from "@/lib/validation/stock";
import { addOpeningStock } from "@/server/domain/stock";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/products/{id}/opening-stock — D01 §4.6 (stock.opening). Needs an
 * `Idempotency-Key` header; a retry with the same key answers 200 with the first result.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "stock.opening" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, "Product not found.");
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = OpeningStockInput.parse(await request.json());
    const { result, replayed } = await addOpeningStock(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
