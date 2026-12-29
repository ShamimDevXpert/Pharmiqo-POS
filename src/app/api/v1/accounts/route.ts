import { accountsOverview } from "@/server/domain/accounts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/accounts — total dues and advances of customers and suppliers (accounts.view). */
export const GET = apiRoute({ permission: "accounts.view" }, async ({ ctx }) =>
  Response.json(await accountsOverview(ctx)),
);
