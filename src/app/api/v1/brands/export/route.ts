import { BrandListQuery } from "@/lib/validation/catalog";
import { listBrands } from "@/server/domain/brands";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = BrandListQuery.parse(params);
  const { items } = await listBrands(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "brands",
    "Brands",
    ["Brand", "Note"],
    items.map((c) => [c.name, c.description]),
  );
});
