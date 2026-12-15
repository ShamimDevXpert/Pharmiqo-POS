import { UpdateUnitInput } from "@/lib/validation/units";
import { deleteUnit, getUnit, updateUnit } from "@/server/domain/units";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const unitId = (id: string) => idOr404(id, "Unit not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => Response.json(await getUnit(ctx, unitId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = unitId(params.id);
    const input = UpdateUnitInput.parse(await request.json());
    return Response.json(await updateUnit(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => {
    await deleteUnit(ctx, unitId(params.id));
    return new Response(null, { status: 204 });
  },
);
