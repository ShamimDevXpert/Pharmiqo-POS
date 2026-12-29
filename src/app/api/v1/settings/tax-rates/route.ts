import { TaxRateInput, SettingsListQuery } from "@/lib/validation/settings";
import { createTaxRate, listTaxRates } from "@/server/domain/tax-rates";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const q = SettingsListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listTaxRates(ctx, q));
});

export const POST = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = TaxRateInput.parse(await request.json());
  return Response.json(await createTaxRate(ctx, input), { status: 201 });
});
