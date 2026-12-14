import "server-only";
import { and, asc, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { AgentInput, AgentListQuery, UpdateAgentInput } from "@/lib/validation/agents";
import type { StaffContext } from "@/server/auth/context";
import { getDb } from "@/server/db/client";
import { auditEvent, commissionAgent, sale } from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";

export type Agent = {
  id: string;
  prefix: string | null;
  firstName: string;
  lastName: string | null;
  name: string;
  email: string | null;
  mobile: string | null;
  address: string | null;
  commissionBp: number;
  updatedAt: string;
};

const FIELDS = [
  "prefix",
  "firstName",
  "lastName",
  "email",
  "mobile",
  "address",
  "commissionBp",
] as const;

function toAgent(r: typeof commissionAgent.$inferSelect): Agent {
  return {
    id: r.id,
    prefix: r.prefix,
    firstName: r.firstName,
    lastName: r.lastName,
    name: [r.prefix, r.firstName, r.lastName].filter(Boolean).join(" "),
    email: r.email,
    mobile: r.mobile,
    address: r.address,
    commissionBp: r.commissionBp,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listAgents(
  ctx: StaffContext,
  q: AgentListQuery,
  opts: { all?: boolean } = {},
) {
  const db = getDb();
  const where: SQL[] = [eq(commissionAgent.organizationId, ctx.organization.id)];
  if (q.q) {
    const like = `%${escapeLike(q.q)}%`;
    where.push(
      or(
        ilike(commissionAgent.firstName, like),
        ilike(commissionAgent.lastName, like),
        ilike(commissionAgent.email, like),
        ilike(commissionAgent.mobile, like),
        ilike(commissionAgent.address, like),
      )!,
    );
  }
  const dir = q.dir === "desc" ? desc : asc;
  const sortCol = {
    name: sql`lower(${commissionAgent.firstName} || ' ' || coalesce(${commissionAgent.lastName}, ''))`,
    email: sql`lower(coalesce(${commissionAgent.email}, ''))`,
    address: sql`lower(coalesce(${commissionAgent.address}, ''))`,
    commission: commissionAgent.commissionBp,
  }[q.sort];
  const base = db
    .select()
    .from(commissionAgent)
    .where(and(...where))
    .orderBy(dir(sortCol), asc(commissionAgent.id));
  const rows = opts.all
    ? await base.limit(10000)
    : await base.limit(q.pageSize).offset((q.page - 1) * q.pageSize);
  const [total] = await db
    .select({ n: count() })
    .from(commissionAgent)
    .where(and(...where));
  return { items: rows.map(toAgent), total: total?.n ?? 0, page: q.page, pageSize: q.pageSize };
}

export async function getAgent(ctx: StaffContext, id: string): Promise<Agent> {
  const [r] = await getDb()
    .select()
    .from(commissionAgent)
    .where(
      and(eq(commissionAgent.id, id), eq(commissionAgent.organizationId, ctx.organization.id)),
    );
  if (!r) throw new DomainError(404, "NOT_FOUND", "Agent not found.");
  return toAgent(r);
}

function values(input: AgentInput) {
  return {
    prefix: input.prefix,
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    mobile: input.mobile,
    address: input.address,
    commissionBp: input.commissionPercent,
  };
}

export async function createAgent(ctx: StaffContext, input: AgentInput) {
  return getDb().transaction(async (tx) => {
    const [r] = await tx
      .insert(commissionAgent)
      .values({ organizationId: ctx.organization.id, ...values(input) })
      .returning();
    if (!r) throw new Error("Agent insert failed");
    await tx.insert(auditEvent).values({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      action: "agent.created",
      entityType: "commission_agent",
      entityId: r.id,
      data: { commissionBp: r.commissionBp },
    });
    return toAgent(r);
  });
}

export async function updateAgent(ctx: StaffContext, id: string, input: UpdateAgentInput) {
  const current = await getAgent(ctx, id);
  const next = values(input);
  const changed = FIELDS.filter((f) => current[f] !== next[f]);
  return getDb().transaction(async (tx) => {
    const [r] = await tx
      .update(commissionAgent)
      .set(next)
      .where(
        and(
          eq(commissionAgent.id, id),
          eq(commissionAgent.organizationId, ctx.organization.id),
          sql`date_trunc('milliseconds', ${commissionAgent.updatedAt}) = ${new Date(input.expectedUpdatedAt).toISOString()}::timestamptz`,
        ),
      )
      .returning();
    if (!r) {
      throw new DomainError(409, "STALE", "Someone else changed this agent. Reload and try again.");
    }
    if (changed.length) {
      await tx.insert(auditEvent).values({
        organizationId: ctx.organization.id,
        actorUserId: ctx.user.id,
        action: "agent.updated",
        entityType: "commission_agent",
        entityId: id,
        data: {
          fields: changed,
          ...(changed.includes("commissionBp")
            ? { commissionBp: { from: current.commissionBp, to: r.commissionBp } }
            : {}),
        },
      });
    }
    return toAgent(r);
  });
}

export async function deleteAgent(ctx: StaffContext, id: string) {
  const current = await getAgent(ctx, id);
  await getDb().transaction(async (tx) => {
    // D69: an agent named on a sale stays, so that the sale keeps its agent. The agent row is
    // locked first: a sale that names it holds a key share on it until it commits.
    await tx
      .select({ id: commissionAgent.id })
      .from(commissionAgent)
      .where(eq(commissionAgent.id, id))
      .for("update");
    const [used] = await tx
      .select({ id: sale.id })
      .from(sale)
      .where(and(eq(sale.organizationId, ctx.organization.id), eq(sale.agentId, id)))
      .limit(1);
    if (used) {
      throw new DomainError(
        409,
        "AGENT_IN_USE",
        "This agent is named on sales and cannot be deleted.",
      );
    }
    await tx
      .delete(commissionAgent)
      .where(
        and(eq(commissionAgent.id, id), eq(commissionAgent.organizationId, ctx.organization.id)),
      );
    await tx.insert(auditEvent).values({
      organizationId: ctx.organization.id,
      actorUserId: ctx.user.id,
      action: "agent.deleted",
      entityType: "commission_agent",
      entityId: id,
      data: { name: current.name, commissionBp: current.commissionBp },
    });
  });
}
