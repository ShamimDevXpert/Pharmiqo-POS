import { FieldLabelsInput } from "@/lib/validation/settings";
import { getBusiness, updateFieldLabels } from "@/server/domain/settings";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ ctx }) =>
  Response.json(await getBusiness(ctx)),
);

export const PATCH = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = FieldLabelsInput.parse(await request.json());
  return Response.json(await updateFieldLabels(ctx, input));
});
