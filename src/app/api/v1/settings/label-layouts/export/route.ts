import { SettingsListQuery } from "@/lib/validation/settings";
import { listLabelLayouts } from "@/server/domain/label-layouts";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = SettingsListQuery.parse(params);
  const { items } = await listLabelLayouts(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "label-layouts",
    "Sticker sizes",
    ["Name", "Kind", "Width mm", "Height mm", "Across", "Down"],
    items.map((r) => [
      r.name,
      r.kind === "roll" ? "Roll" : "A4 sheet",
      r.labelW / 10,
      r.labelH / 10,
      r.cols,
      r.rows,
    ]),
  );
});
