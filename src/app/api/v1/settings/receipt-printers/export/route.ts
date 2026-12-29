import { SettingsListQuery } from "@/lib/validation/settings";
import { listReceiptPrinters } from "@/server/domain/receipt-printers";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";
const yes = (v: boolean) => (v ? "Yes" : "No");
export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = SettingsListQuery.parse(params);
  const { items } = await listReceiptPrinters(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "receipt-printers",
    "Receipt printers",
    ["Name", "Location", "Paper", "Prints by itself", "Default"],
    items.map((r) => [
      r.name,
      r.branchName,
      r.paper === "a4" ? "A4" : "80 mm",
      yes(r.autoPrint),
      yes(r.isDefault),
    ]),
  );
});
