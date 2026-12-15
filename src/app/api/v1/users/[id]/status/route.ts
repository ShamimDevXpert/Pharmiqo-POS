import { z } from "zod";
import { DomainError } from "@/server/domain/errors";
import { setUserStatus } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

const Body = z.object({ active: z.boolean(), expectedUpdatedAt: z.iso.datetime({ offset: true }) });

/** PUT /api/v1/users/:id/status — disable (ends all sessions) or re-enable a staff member. */
export const PUT = apiRoute<{ id: string }>(
  { permission: "users.manage" },
  async ({ request, ctx, params }) => {
    if (!z.uuid().safeParse(params.id).success)
      throw new DomainError(404, "NOT_FOUND", "User not found.");
    const body = Body.parse(await request.json());
    return Response.json(await setUserStatus(ctx, params.id, body.active, body.expectedUpdatedAt));
  },
);
