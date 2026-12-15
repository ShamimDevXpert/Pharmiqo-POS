import { CustomerGroupInput, CustomerGroupListQuery } from "@/lib/validation/contacts";
import { createCustomerGroup, listCustomerGroups } from "@/server/domain/customer-groups";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/customer-groups — V01 0:19. */
export const GET = apiRoute({ permission: "customer_groups.manage" }, async ({ request, ctx }) => {
  const q = CustomerGroupListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listCustomerGroups(ctx, q));
});

export const POST = apiRoute({ permission: "customer_groups.manage" }, async ({ request, ctx }) => {
  const input = CustomerGroupInput.parse(await request.json());
  return Response.json(await createCustomerGroup(ctx, input), { status: 201 });
});
