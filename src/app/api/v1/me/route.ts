import { apiRoute } from "@/server/http/api";
import { serializeMe } from "@/server/http/me";

export const dynamic = "force-dynamic";

/** GET /api/v1/me — the signed-in staff member, their permissions and branches. */
export const GET = apiRoute({}, async ({ ctx }) => Response.json(serializeMe(ctx)));
