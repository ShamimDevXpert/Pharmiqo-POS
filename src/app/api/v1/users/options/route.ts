import { assignableOptions } from "@/server/domain/users";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/users/options — roles and locations the caller may assign. */
export const GET = apiRoute({ permission: "users.manage" }, async ({ ctx }) =>
  Response.json(await assignableOptions(ctx)),
);
