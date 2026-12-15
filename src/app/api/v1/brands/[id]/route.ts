import { UpdateBrandInput } from "@/lib/validation/catalog";
import { deleteBrand, getBrand, updateBrand } from "@/server/domain/brands";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const brandId = (id: string) => idOr404(id, "Brand not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => Response.json(await getBrand(ctx, brandId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = brandId(params.id);
    const input = UpdateBrandInput.parse(await request.json());
    return Response.json(await updateBrand(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => {
    await deleteBrand(ctx, brandId(params.id));
    return new Response(null, { status: 204 });
  },
);
