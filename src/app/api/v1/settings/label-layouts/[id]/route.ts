import { UpdateLabelLayoutInput } from "@/lib/validation/settings";
import {
  deleteLabelLayout,
  getLabelLayout,
  updateLabelLayout,
} from "@/server/domain/label-layouts";
import { apiRoute } from "@/server/http/api";
import { idOr404 } from "@/server/http/ids";

export const dynamic = "force-dynamic";

const recordId = (id: string) => idOr404(id, "Sticker size not found.");

export const GET = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => Response.json(await getLabelLayout(ctx, recordId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ request, ctx, params }) => {
    const id = recordId(params.id);
    const input = UpdateLabelLayoutInput.parse(await request.json());
    return Response.json(await updateLabelLayout(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "settings.manage" },
  async ({ ctx, params }) => {
    await deleteLabelLayout(ctx, recordId(params.id));
    return new Response(null, { status: 204 });
  },
);
