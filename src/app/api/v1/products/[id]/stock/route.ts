import { productStock } from "@/server/domain/stock";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

/** GET /api/v1/products/{id}/stock — stock per branch and batch (stock.view). */
export const GET = apiRoute<{ id: string }>({ permission: "stock.view" }, async ({ ctx, params }) =>
  Response.json(await productStock(ctx, idOr404(params.id, "Product not found."))),
);
