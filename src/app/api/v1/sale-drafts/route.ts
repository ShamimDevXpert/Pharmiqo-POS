import { z } from "zod";
import { SALE_DRAFT_KINDS, SaleDraftInput, SaleDraftListQuery } from "@/lib/validation/sales";
import { IdempotencyKey } from "@/lib/validation/stock";
import { listDrafts, saveDraft } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

const Kind = z.enum(SALE_DRAFT_KINDS, "Choose draft, quotation or suspended");

/** GET /api/v1/sale-drafts?kind=draft|quotation|suspended — D82, visibility D81. */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const kind = Kind.parse(params.kind);
  delete params.kind;
  return Response.json(await listDrafts(ctx, kind, SaleDraftListQuery.parse(params)));
});

/**
 * POST /api/v1/sale-drafts — D79 (pos.sell). Needs an `Idempotency-Key` header. Saves the cart
 * at the location of the caller's open register; takes no stock, money or invoice number.
 */
export const POST = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = SaleDraftInput.parse(await request.json());
  const { result, replayed } = await saveDraft(ctx, input, key, null);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
