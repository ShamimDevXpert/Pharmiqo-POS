import { SettingsListQuery } from "@/lib/validation/settings";
import { listBranches } from "@/server/domain/branches";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";
const yes = (v: boolean) => (v ? "Yes" : "No");
export const GET = apiRoute({ permission: "branches.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = SettingsListQuery.parse(params);
  const { items } = await listBranches(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "branches",
    "Business locations",
    ["Code", "Name", "Name in Bangla", "Address", "Phone", "Invoice layout", "Active"],
    items.map((r) => [
      r.code,
      r.name,
      r.nameBn,
      r.address,
      r.phone,
      r.invoiceLayoutName,
      yes(r.isActive),
    ]),
  );
});
