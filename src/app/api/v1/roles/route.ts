import { RoleInput, RoleListQuery } from "@/lib/validation/roles";
import { createRole, listRoles, permissionGroups } from "@/server/domain/roles";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/roles — roles of the caller's organization, with user counts and the permission catalog. */
export const GET = apiRoute({ permission: "roles.manage" }, async ({ request, ctx }) => {
  const q = RoleListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json({ ...(await listRoles(ctx, q)), catalog: permissionGroups() });
});

/** POST /api/v1/roles — add a role (D01 §2.1). */
export const POST = apiRoute({ permission: "roles.manage" }, async ({ request, ctx }) => {
  const input = RoleInput.parse(await request.json());
  return Response.json(await createRole(ctx, input), { status: 201 });
});
