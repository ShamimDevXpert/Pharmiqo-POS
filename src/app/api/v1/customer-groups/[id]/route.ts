import { UpdateCustomerGroupInput } from "@/lib/validation/contacts";
import {
  deleteCustomerGroup,
  getCustomerGroup,
  updateCustomerGroup,
} from "@/server/domain/customer-groups";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const groupId = (id: string) => idOr404(id, "Customer group not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "customer_groups.manage" },
  async ({ ctx, params }) => Response.json(await getCustomerGroup(ctx, groupId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "customer_groups.manage" },
  async ({ request, ctx, params }) => {
    const id = groupId(params.id);
    const input = UpdateCustomerGroupInput.parse(await request.json());
    return Response.json(await updateCustomerGroup(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "customer_groups.manage" },
  async ({ ctx, params }) => {
    await deleteCustomerGroup(ctx, groupId(params.id));
    return new Response(null, { status: 204 });
  },
);
