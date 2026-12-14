import { BrandInput, BrandListQuery } from "@/lib/validation/catalog";
import { createBrand, listBrands } from "@/server/domain/brands";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/brands — D01 §4.2. */
export const GET = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const q = BrandListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listBrands(ctx, q));
});

export const POST = apiRoute({ permission: "catalog.manage" }, async ({ request, ctx }) => {
  const input = BrandInput.parse(await request.json());
  return Response.json(await createBrand(ctx, input), { status: 201 });
});
