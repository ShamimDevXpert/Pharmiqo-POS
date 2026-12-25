import { z } from "zod";
import { UpdateUserInput } from "@/lib/validation/users";
import { DomainError } from "@/server/domain/errors";
import { getStaff, updateUser } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

function staffId(id: string): string {
  if (!z.uuid().safeParse(id).success) throw new DomainError(404, "NOT_FOUND", "User not found.");
  return id;
}

export const GET = apiRoute<{ id: string }>({ permission: "users.view" }, async ({ ctx, params }) =>
  Response.json(await getStaff(ctx, staffId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "users.manage" },
  async ({ request, ctx, params }) => {
    const id = staffId(params.id);
    const input = UpdateUserInput.parse(await request.json());
    return Response.json(await updateUser(ctx, id, input));
  },
);
