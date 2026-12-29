import { SettingsListQuery } from "@/lib/validation/settings";
import { listTaxRates } from "@/server/domain/tax-rates";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";
import { formatPercentBp } from "@/lib/percent";
export const dynamic = "force-dynamic";
const yes = (v: boolean) => (v ? "Yes" : "No");
export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = SettingsListQuery.parse(params);
  const { items } = await listTaxRates(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "tax-rates",
    "Tax rates",
    ["Name", "Rate %", "In use", "Default"],
    items.map((r) => [r.name, formatPercentBp(r.rateBp), yes(r.isActive), yes(r.isDefault)]),
  );
});
