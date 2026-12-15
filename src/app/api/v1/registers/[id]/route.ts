import { getRegister } from "@/server/domain/registers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/registers/{id} — S22 register details; own, or any with registers.manage. */
export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getRegister(ctx, idOr404(params.id, "Cash register not found."))),
);
