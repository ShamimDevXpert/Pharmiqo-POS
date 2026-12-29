import { UpdateInvoiceLayoutInput } from "@/lib/validation/settings";
import {
  deleteInvoiceLayout,
  getInvoiceLayout,
  updateInvoiceLayout,
} from "@/server/domain/invoice-layouts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const recordId = (id: string) => idOr404(id, "Invoice layout not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => Response.json(await getInvoiceLayout(ctx, recordId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ request, ctx, params }) => {
    const id = recordId(params.id);
    const input = UpdateInvoiceLayoutInput.parse(await request.json());
    return Response.json(await updateInvoiceLayout(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => {
    await deleteInvoiceLayout(ctx, recordId(params.id));
    return new Response(null, { status: 204 });
  },
);
