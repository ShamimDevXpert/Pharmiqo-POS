import { BalanceListQuery } from "@/lib/validation/accounts";
import { listBalances } from "@/server/domain/accounts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts/customers — each customer with due and advance (accounts.view). */
export const GET = apiRoute({ permission: "accounts.view" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listBalances(ctx, "customer", BalanceListQuery.parse(params)));
});
