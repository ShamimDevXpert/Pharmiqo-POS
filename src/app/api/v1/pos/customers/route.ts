import { PosCustomerQuery } from "@/lib/validation/sales";
import { posCustomers } from "@/server/domain/pos";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/pos/customers?q=&limit= — active customers for the counter (pos.sell). */
export const GET = apiRoute({ permission: "pos.sell" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await posCustomers(ctx, PosCustomerQuery.parse(params)));
});
