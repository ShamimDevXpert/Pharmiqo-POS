import { UnitInput, UnitListQuery } from "@/lib/validation/units";
import { createUnit, listUnits } from "@/server/domain/units";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/units — D01 §4.1. */
export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const q = UnitListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listUnits(ctx, q));
});

export const POST = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const input = UnitInput.parse(await request.json());
  return Response.json(await createUnit(ctx, input), { status: 201 });
});
