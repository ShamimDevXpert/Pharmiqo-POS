import { z } from "zod";
import { SaleReturnInput } from "@/lib/validation/sales";
import { IdempotencyKey } from "@/lib/validation/stock";
import { DomainError } from "@/server/domain/errors";
import { postSaleReturn, saleReturnForm } from "@/server/domain/sale-returns";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

function saleId(id: string): string {
  if (!z.uuid().safeParse(id).success) throw new DomainError(404, "NOT_FOUND", "Sale not found.");
  return id;
}

/** GET /api/v1/sales/{id}/returns — what can still be returned, per sold lot (D94; sales.return). */
export const GET = apiRoute<{ id: string }>(
  { permission: "sales.return" },
  async ({ ctx, params }) => Response.json(await saleReturnForm(ctx, saleId(params.id))),
);

/**
 * POST /api/v1/sales/{id}/returns — D94-D97 (sales.return, open register at the sale's location,
 * `Idempotency-Key`). Takes goods back per lot, refunds or credits the value, holds the goods.
 */
export const POST = apiRoute<{ id: string }>(
  { permission: "sales.return" },
  async ({ request, ctx, params }) => {
    const id = saleId(params.id);
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = SaleReturnInput.parse(await request.json());
    const { result, replayed } = await postSaleReturn(ctx, id, input, key);
    return Response.json(result, { status: replayed ? 200 : 201 });
  },
);
