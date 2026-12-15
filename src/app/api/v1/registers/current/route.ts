import { currentRegister } from "@/server/domain/registers";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/registers/current — the caller's open register, or `null` (pos.sell). */
export const GET = apiRoute({ permission: "pos.sell" }, async ({ ctx }) =>
  Response.json({ register: await currentRegister(ctx) }),
);
