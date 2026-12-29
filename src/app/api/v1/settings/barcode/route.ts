import { DefaultLabelInput } from "@/lib/validation/settings";
import { getBusiness, updateDefaultLabel } from "@/server/domain/settings";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ ctx }) =>
  Response.json(await getBusiness(ctx)),
);

export const PATCH = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = DefaultLabelInput.parse(await request.json());
  return Response.json(await updateDefaultLabel(ctx, input));
});
