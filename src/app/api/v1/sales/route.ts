import { SaleInput, SaleListQuery } from "@/lib/validation/sales";
import { IdempotencyKey } from "@/lib/validation/stock";
import { postSale } from "@/server/domain/sales";
import { listSales } from "@/server/domain/sales-list";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/sales — D77 List POS: own sales (pos.sell) and all at one's locations (sales.view). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listSales(ctx, SaleListQuery.parse(params)));
});

/**
 * POST /api/v1/sales — D01 §6.1 (pos.sell). Needs an `Idempotency-Key` header. Posts the sale in
 * the caller's open register: invoice, lot allocations, stock, payments and cash effect in one
 * transaction. The same key and request again returns the first answer with status 200.
 */
export const POST = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = SaleInput.parse(await request.json());
  const { result, replayed } = await postSale(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
