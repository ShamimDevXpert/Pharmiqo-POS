import { LabelLayoutInput, SettingsListQuery } from "@/lib/validation/settings";
import { createLabelLayout, listLabelLayouts } from "@/server/domain/label-layouts";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const q = SettingsListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listLabelLayouts(ctx, q));
});

export const POST = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = LabelLayoutInput.parse(await request.json());
  return Response.json(await createLabelLayout(ctx, input), { status: 201 });
});
