import { UpdateReceiptPrinterInput } from "@/lib/validation/settings";
import {
  deleteReceiptPrinter,
  getReceiptPrinter,
  updateReceiptPrinter,
} from "@/server/domain/receipt-printers";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const recordId = (id: string) => idOr404(id, "Receipt printer not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => Response.json(await getReceiptPrinter(ctx, recordId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ request, ctx, params }) => {
    const id = recordId(params.id);
    const input = UpdateReceiptPrinterInput.parse(await request.json());
    return Response.json(await updateReceiptPrinter(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => {
    await deleteReceiptPrinter(ctx, recordId(params.id));
    return new Response(null, { status: 204 });
  },
);
