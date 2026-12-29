import { BusinessInput } from "@/lib/validation/settings";
import { getBusiness, updateBusiness } from "@/server/domain/settings";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

export const GET = apiRoute({ permission: "settings.manage" }, async ({ ctx }) =>
  Response.json(await getBusiness(ctx)),
);

export const PATCH = apiRoute({ permission: "settings.manage" }, async ({ request, ctx }) => {
  const input = BusinessInput.parse(await request.json());
  return Response.json(await updateBusiness(ctx, input));
});
