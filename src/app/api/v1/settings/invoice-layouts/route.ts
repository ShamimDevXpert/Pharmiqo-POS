import { InvoiceLayoutInput, SettingsListQuery } from "@/lib/validation/settings";
import { createInvoiceLayout, listInvoiceLayouts } from "@/server/domain/invoice-layouts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const q = SettingsListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listInvoiceLayouts(ctx, q));
});

export const POST = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = InvoiceLayoutInput.parse(await request.json());
  return Response.json(await createInvoiceLayout(ctx, input), { status: 201 });
});
