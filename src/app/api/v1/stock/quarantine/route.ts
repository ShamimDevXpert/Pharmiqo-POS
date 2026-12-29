import { QuarantineInput, QuarantineQuery } from "@/lib/validation/returns";
import { IdempotencyKey } from "@/lib/validation/stock";
import { listHeld, listHoldEvents, resolveHeld } from "@/server/domain/quarantine";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock/quarantine?view=held|history — returned units held out of sale (stock.view). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const q = QuarantineQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(q.view === "held" ? await listHeld(ctx, q) : await listHoldEvents(ctx, q));
});

/**
 * POST /api/v1/stock/quarantine — D108 put held units back on the shelf or write them off
 * (stock.release). Needs an `Idempotency-Key` header.
 */
export const POST = apiRoute({ permission: "stock.release" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = QuarantineInput.parse(await request.json());
  const { result, replayed } = await resolveHeld(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
