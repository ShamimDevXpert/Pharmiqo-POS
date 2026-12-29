import { IdempotencyKey } from "@/lib/validation/stock";
import { CreateTransferInput, TransferListQuery } from "@/lib/validation/stock-documents";
import { createTransfer, listTransfers } from "@/server/domain/stock-transfers";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/stock-transfers — transfers from and to the caller's locations (transfers.view). */
export const GET = apiRoute({}, async ({ request, ctx }) => {
  const q = TransferListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listTransfers(ctx, q));
});

/** POST /api/v1/stock-transfers — add one (transfers.create). Needs an `Idempotency-Key` header. */
export const POST = apiRoute({ permission: "transfers.create" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = CreateTransferInput.parse(await request.json());
  const { result, replayed } = await createTransfer(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
