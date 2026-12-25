import { CategoryListQuery } from "@/lib/validation/catalog";
import { listCategories } from "@/server/domain/categories";
import { apiRoute } from "@/server/http/api";
import { exportFormat, exportResponse } from "@/server/http/export";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  delete params.format;
  const q = CategoryListQuery.parse(params);
  const { items } = await listCategories(ctx, q, { all: true });
  return exportResponse(
    exportFormat(request.url),
    "categories",
    "Categories",
    ["Category", "Category Code", "Description"],
    items.map((c) => [c.name, c.code, c.description]),
  );
});
