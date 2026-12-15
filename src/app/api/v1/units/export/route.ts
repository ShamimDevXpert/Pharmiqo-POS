import { UnitListQuery } from "@/lib/validation/units";
import { listUnits } from "@/server/domain/units";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = UnitListQuery.parse(params);
  const { items } = await listUnits(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "units",
    "Units",
    ["Name", "Short name", "Allow decimal", "Multiple of", "Base unit"],
    items.map((u) => [
      u.name,
      u.shortName,
      u.allowDecimal ? "Yes" : "No",
      u.baseMultiplier,
      u.baseUnitName,
    ]),
  );
});
