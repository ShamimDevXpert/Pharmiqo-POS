import { z } from "zod";
import { BRANCH_COOKIE, requireBranch } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent } from "@/server/db/schema";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

const Body = z.object({ branchId: z.uuid() });

/** PUT /api/v1/me/branch — switch the working branch for this browser session. */
export const PUT = apiRoute({}, async ({ request, ctx }) => {
  const { branchId } = Body.parse(await request.json());
  const target = requireBranch(ctx, branchId);
  if (ctx.currentBranch?.id !== target.id) {
    await getDb()
      .insert(auditEvent)
      .values({
        organizationId: ctx.organization.id,
        branchId: target.id,
        actorUserId: ctx.user.id,
        action: "session.branch_switched",
        entityType: "branch",
        entityId: target.id,
        data: { from: ctx.currentBranch?.code ?? null, to: target.code },
      });
  }
  const res = Response.json({ currentBranch: target });
  res.headers.append(
    "Set-Cookie",
    `${BRANCH_COOKIE}=${target.id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 12}${
      process.env.BETTER_AUTH_URL?.startsWith("https://") ? "; Secure" : ""
    }`,
  );
  return res;
});
