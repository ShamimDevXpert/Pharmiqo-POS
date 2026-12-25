import { suspendedSales } from "@/server/domain/sale-drafts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/pos/suspended — D82: the caller's suspended sales at this location. */
export const GET = apiRoute({ permission: "pos.sell" }, async ({ ctx }) =>
  Response.json({ items: await suspendedSales(ctx) }),
);
