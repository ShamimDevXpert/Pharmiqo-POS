import { CategoryInput, CategoryListQuery } from "@/lib/validation/catalog";
import { createCategory, listCategories } from "@/server/domain/categories";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/categories — V01 0:39. */
export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const q = CategoryListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listCategories(ctx, q));
});

export const POST = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const input = CategoryInput.parse(await request.json());
  return Response.json(await createCategory(ctx, input), { status: 201 });
});
