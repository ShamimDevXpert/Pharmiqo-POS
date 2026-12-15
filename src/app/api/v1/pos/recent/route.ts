import { recentTransactions } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/pos/recent — D82: the caller's last 10 sales, quotations and drafts here. */
export const GET = apiRoute({ permission: "pos.sell" }, async ({ ctx }) =>
  Response.json(await recentTransactions(ctx)),
);
