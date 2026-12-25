import { z } from "zod";
import { UpdateAgentInput } from "@/lib/validation/agents";
import { deleteAgent, getAgent, updateAgent } from "@/server/domain/agents";
import { DomainError } from "@/server/domain/errors";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

function agentId(id: string): string {
  if (!z.uuid().safeParse(id).success) throw new DomainError(404, "NOT_FOUND", "Agent not found.");
  return id;
}

export const GET = apiRoute<{ id: string }>(
  { permission: "agents.view" },
  async ({ ctx, params }) => Response.json(await getAgent(ctx, agentId(params.id))),
);

export const PATCH = apiRoute<{ id: string }>(
  { permission: "agents.manage" },
  async ({ request, ctx, params }) => {
    const id = agentId(params.id);
    const input = UpdateAgentInput.parse(await request.json());
    return Response.json(await updateAgent(ctx, id, input));
  },
);

export const DELETE = apiRoute<{ id: string }>(
  { permission: "agents.manage" },
  async ({ ctx, params }) => {
    await deleteAgent(ctx, agentId(params.id));
    return new Response(null, { status: 204 });
  },
);
