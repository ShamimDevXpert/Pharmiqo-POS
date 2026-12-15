import { z } from "zod";
import { DomainError } from "@/server/domain/errors";
import { getSaleReturn } from "@/server/domain/sale-returns";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/sale-returns/{id} — a sale return, for whoever may open its sale (D98). */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) => {
  if (!z.uuid().safeParse(params.id).success) {
    throw new DomainError(404, "NOT_FOUND", "Sale return not found.");
  }
  return Response.json(await getSaleReturn(ctx, params.id));
});
