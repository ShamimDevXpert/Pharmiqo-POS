import { z } from "zod";
import { UpdateRoleInput } from "@/lib/validation/roles";
import { DomainError } from "@/server/domain/errors";
import { deleteRole, getRole, updateRole } from "@/server/domain/roles";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

function roleId(id: string): string {
  if (!z.uuid().safeParse(id).success) throw new DomainError(404, "NOT_FOUND", "Role not found.");
  return id;
}

export const GET = apiRoute<{ id: string }>(
  { permission: "roles.manage" },
  async ({ ctx, params }) => Response.json(await getRole(ctx, roleId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "roles.manage" },
  async ({ request, ctx, params }) => {
    const id = roleId(params.id);
    const input = UpdateRoleInput.parse(await request.json());
    return Response.json(await updateRole(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "roles.manage" },
  async ({ ctx, params }) => {
    await deleteRole(ctx, roleId(params.id));
    return new Response(null, { status: 204 });
  },
);
