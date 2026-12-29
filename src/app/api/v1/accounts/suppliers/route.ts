import { BalanceListQuery } from "@/lib/validation/accounts";
import { listBalances } from "@/server/domain/accounts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts/suppliers — each supplier with due and refund due (accounts.view). */
export const GET = apiRoute({ permission: "accounts.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listBalances(ctx, "supplier", BalanceListQuery.parse(params)));
});
