import { SaleDraftInput } from "@/lib/validation/sales";
import { IdempotencyKey } from "@/lib/validation/stock";
import { deleteDraft, getDraft, saveDraft } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const draftId = (id: string) => idOr404(id, "Saved cart not found.");

/** GET /api/v1/sale-drafts/{id} — the saved cart with its lines (D81 visibility). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getDraft(ctx, draftId(params.id))),
);

/**
 * PUT /api/v1/sale-drafts/{id} — D80: save an opened cart again (own, unsold, this location).
 * Another kind gets a new number and the old one goes. Needs an `Idempotency-Key` header.
 */
export const PUT = apiRoute<{ id: string }>(
  { permission: "pos.sell" },
  async ({ request, ctx, params }) => {
    const id = draftId(params.id);
    const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
    const input = SaleDraftInput.parse(await request.json());
    const { result } = await saveDraft(ctx, input, key, id);
    return Response.json(result);
  },
);

/** DELETE /api/v1/sale-drafts/{id} — an unsold one (D80, D81). */
export const DELETE = apiRoute<{ id: string }>({}, async ({ ctx, params }) => {
  await deleteDraft(ctx, draftId(params.id));
  return new Response(null, { status: 204 });
});
