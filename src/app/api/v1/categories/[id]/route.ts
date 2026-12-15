import { UpdateCategoryInput } from "@/lib/validation/catalog";
import { deleteCategory, getCategory, updateCategory } from "@/server/domain/categories";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const categoryId = (id: string) => idOr404(id, "Category not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => Response.json(await getCategory(ctx, categoryId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = categoryId(params.id);
    const input = UpdateCategoryInput.parse(await request.json());
    return Response.json(await updateCategory(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => {
    await deleteCategory(ctx, categoryId(params.id));
    return new Response(null, { status: 204 });
  },
);
