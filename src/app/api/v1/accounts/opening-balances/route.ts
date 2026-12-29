import { OpeningBalanceInput, OpeningListQuery } from "@/lib/validation/accounts";
import { IdempotencyKey } from "@/lib/validation/stock";
import { createOpeningBalance, listOpeningBalances } from "@/server/domain/opening-balances";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts/opening-balances — D110 (accounts.view), within the caller's branches. */
export const GET = apiRoute({ permission: "accounts.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listOpeningBalances(ctx, OpeningListQuery.parse(params)));
});

/** POST /api/v1/accounts/opening-balances (accounts.manage). Needs an `Idempotency-Key` header. */
export const POST = apiRoute({ permission: "accounts.manage" }, async ({ request, ctx }) => {
  const key = IdempotencyKey.parse(request.headers.get("idempotency-key") ?? undefined);
  const input = OpeningBalanceInput.parse(await request.json());
  const { result, replayed } = await createOpeningBalance(ctx, input, key);
  return Response.json(result, { status: replayed ? 200 : 201 });
});
