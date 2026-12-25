import { AgentInput, AgentListQuery } from "@/lib/validation/agents";
import { createAgent, listAgents } from "@/server/domain/agents";
import { apiRoute } from "@/server/http/api";

export const dynamic = "force-dynamic";

/** GET /api/v1/agents — sales commission agents (S01). */
export const GET = apiRoute({ permission: "agents.view" }, async ({ request, ctx }) => {
  const q = AgentListQuery.parse(Object.fromEntries(new URL(request.url).searchParams));
  return Response.json(await listAgents(ctx, q));
});

/** POST /api/v1/agents — add an agent (S02). */
export const POST = apiRoute({ permission: "agents.manage" }, async ({ request, ctx }) => {
  const input = AgentInput.parse(await request.json());
  return Response.json(await createAgent(ctx, input), { status: 201 });
});
