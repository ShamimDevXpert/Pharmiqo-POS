import { UpdateTaxRateInput } from "@/lib/validation/settings";
import { deleteTaxRate, getTaxRate, updateTaxRate } from "@/server/domain/tax-rates";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const recordId = (id: string) => idOr404(id, "Tax rate not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => Response.json(await getTaxRate(ctx, recordId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ request, ctx, params }) => {
    const id = recordId(params.id);
    const input = UpdateTaxRateInput.parse(await request.json());
    return Response.json(await updateTaxRate(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => {
    await deleteTaxRate(ctx, recordId(params.id));
    return new Response(null, { status: 204 });
  },
);
