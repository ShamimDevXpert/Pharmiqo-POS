import { parseUpdateProductInput } from "@/lib/validation/products";
import { deleteProduct, getProduct, updateProduct } from "@/server/domain/products";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const NOT_FOUND = "Product not found.";

export const GET = apiRoute<{ id: string }>({}, async ({ ctx, params }) =>
  Response.json(await getProduct(ctx, idOr404(params.id, NOT_FOUND))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ request, ctx, params }) => {
    const id = idOr404(params.id, NOT_FOUND);
    const input = parseUpdateProductInput(await request.json());
    return Response.json(await updateProduct(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "catalog.manage" },
  async ({ ctx, params }) => {
    await deleteProduct(ctx, idOr404(params.id, NOT_FOUND));
    return new Response(null, { status: 204 });
  },
);
