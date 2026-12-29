import { ReceiptPrinterInput, SettingsListQuery } from "@/lib/validation/settings";
import { createReceiptPrinter, listReceiptPrinters } from "@/server/domain/receipt-printers";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const q = SettingsListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listReceiptPrinters(ctx, q));
});

export const POST = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = ReceiptPrinterInput.parse(await request.json());
  return Response.json(await createReceiptPrinter(ctx, input), { status: 201 });
});
