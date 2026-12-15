import { getSale } from "@/server/domain/sales";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/sales/{id} — a posted sale: one's own (pos.sell) or at one's locations (sales.view). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getSale(ctx, idOr404(params.id, "Sale not found."))),
);
