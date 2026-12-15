import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { GET as listAgents, POST as postAgent } from "@/app/api/v1/agents/route";
import {
  DELETE as deleteAgent,
  GET as getAgent,
  PATCH as patchAgent,
} from "@/app/api/v1/agents/[id]/route";
import { GET as exportAgents } from "@/app/api/v1/agents/export/route";
import { GET as exportUsers } from "@/app/api/v1/users/export/route";
import { GET as getMe } from "@/app/api/v1/me/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, commissionAgent, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Agents-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
let orgA: string;
let orgB: string;

type ErrBody = { error: { code: string; details?: { path: string }[] } };
type Agent = {
  id: string;
  name: string;
  email: string | null;
  mobile: string | null;
  commissionBp: number;
  updatedAt: string;
};

function req(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const agent = (over: Record<string, unknown> = {}) => ({
  prefix: "Md.",
  firstName: "Sofi",
  lastName: "",
  email: "",
  mobile: "01675714921",
  address: "Barisal",
  commissionPercent: "5",
  ...over,
});
const create = (cookie: string, body: unknown) =>
  postAgent(req("POST", "/api/v1/agents", { cookie, body }), noParams);

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (await ensureOrganization(db, { name: "A", branches: [{ code: "A1", name: "A1" }] })).id;
  orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] })).id;
  const [viewer] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Agent Viewer" })
    .returning();
  await db.insert(rolePermission).values([
    { roleId: viewer!.id, permission: "dashboard.view" },
    { roleId: viewer!.id, permission: "agents.view" },
  ]);
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["viewer_a", orgA, "Agent Viewer"],
    ["cashier_a", orgA, "Cashier"],
    ["owner_b", orgB, "Owner"],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: PASSWORD,
      roleName,
      allBranches: true,
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("agents", () => {
  it("owner holds permissions added by later releases without stored rows", async () => {
    // Simulate an organization created before agents existed: drop the owner's stored agent rows.
    const [owner] = await db
      .select()
      .from(role)
      .where(and(eq(role.organizationId, orgA), eq(role.isSystem, true)));
    await db
      .delete(rolePermission)
      .where(
        and(
          eq(rolePermission.roleId, owner!.id),
          inArray(rolePermission.permission, ["agents.view", "agents.manage"]),
        ),
      );
    const me = (await (
      await getMe(req("GET", "/", { cookie: cookies["owner_a"] }), noParams)
    ).json()) as {
      permissions: string[];
    };
    expect(me.permissions).toEqual(expect.arrayContaining(["agents.view", "agents.manage"]));
  });

  it("permissions: view-only can list but not write; cashier gets 403", async () => {
    expect(
      (await listAgents(req("GET", "/api/v1/agents", { cookie: cookies["cashier_a"] }), noParams))
        .status,
    ).toBe(403);
    expect(
      (await listAgents(req("GET", "/api/v1/agents", { cookie: cookies["viewer_a"] }), noParams))
        .status,
    ).toBe(200);
    expect((await create(cookies["viewer_a"]!, agent())).status).toBe(403);
  });

  it("creates, keeps leading zeros, stores basis points and audits", async () => {
    const res = await create(
      cookies["owner_a"]!,
      agent({ commissionPercent: "12.5", mobile: "0167-571 4921" }),
    );
    expect(res.status).toBe(201);
    const a = (await res.json()) as Agent;
    expect(a).toMatchObject({
      name: "Md. Sofi",
      mobile: "01675714921",
      commissionBp: 1250,
      email: null,
    });
    const ev = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "agent.created"), eq(auditEvent.entityId, a.id)));
    expect(ev).toHaveLength(1);
  });

  it("validates fields with 422 and field paths", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ firstName: " " }, "firstName"],
      [{ email: "nope" }, "email"],
      [{ mobile: "12345" }, "mobile"],
      [{ commissionPercent: "100.5" }, "commissionPercent"],
      [{ commissionPercent: "abc" }, "commissionPercent"],
      [{ address: "x".repeat(501) }, "address"],
      [{ prefix: "x".repeat(17) }, "prefix"],
    ];
    for (const [over, path] of cases) {
      const res = await create(cookies["owner_a"]!, agent(over));
      expect(res.status, JSON.stringify(over)).toBe(422);
      const body = (await res.json()) as ErrBody;
      expect(body.error.details!.map((d) => d.path)).toContain(path);
    }
    // Optional fields may be blank; landline accepted.
    expect(
      (await create(cookies["owner_a"]!, agent({ mobile: "", address: "", commissionPercent: "" })))
        .status,
    ).toBe(201);
    expect((await create(cookies["owner_a"]!, agent({ mobile: "029660000" }))).status).toBe(201);
  });

  it("edits with concurrency, audits changed fields, is org-scoped, deletes", async () => {
    const a = (await (
      await create(cookies["owner_a"]!, agent({ firstName: "Helal" }))
    ).json()) as Agent;
    const body = {
      ...agent({ firstName: "Helal", commissionPercent: "2" }),
      expectedUpdatedAt: a.updatedAt,
    };
    const ok = await patchAgent(
      req("PATCH", "/", { cookie: cookies["owner_a"], body }),
      idParams(a.id),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Agent).commissionBp).toBe(200);
    const stale = await patchAgent(
      req("PATCH", "/", { cookie: cookies["owner_a"], body }),
      idParams(a.id),
    );
    expect(((await stale.json()) as ErrBody).error.code).toBe("STALE");
    const [ev] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "agent.updated"), eq(auditEvent.entityId, a.id)));
    expect(ev!.data).toMatchObject({
      fields: ["commissionBp"],
      commissionBp: { from: 500, to: 200 },
    });

    // Other organization cannot see, edit or delete it.
    expect(
      (await getAgent(req("GET", "/", { cookie: cookies["owner_b"] }), idParams(a.id))).status,
    ).toBe(404);
    expect(
      (await deleteAgent(req("DELETE", "/", { cookie: cookies["owner_b"] }), idParams(a.id)))
        .status,
    ).toBe(404);
    const listB = (await (
      await listAgents(req("GET", "/api/v1/agents", { cookie: cookies["owner_b"] }), noParams)
    ).json()) as { total: number };
    expect(listB.total).toBe(0);

    expect(
      (await deleteAgent(req("DELETE", "/", { cookie: cookies["owner_a"] }), idParams(a.id)))
        .status,
    ).toBe(204);
    expect(
      await db.select().from(commissionAgent).where(eq(commissionAgent.id, a.id)),
    ).toHaveLength(0);
    expect(
      (await deleteAgent(req("DELETE", "/", { cookie: cookies["owner_a"] }), idParams(a.id)))
        .status,
    ).toBe(404);
  });

  it("lists with search and sort by commission", async () => {
    const list = (await (
      await listAgents(
        req("GET", "/api/v1/agents?sort=commission&dir=desc", { cookie: cookies["owner_a"] }),
        noParams,
      )
    ).json()) as { items: Agent[] };
    const bps = list.items.map((i) => i.commissionBp);
    expect(bps).toEqual([...bps].sort((x, y) => y - x));
    const found = (await (
      await listAgents(
        req("GET", "/api/v1/agents?q=0167", { cookie: cookies["owner_a"] }),
        noParams,
      )
    ).json()) as { items: Agent[] };
    expect(found.items.every((i) => i.mobile?.includes("0167"))).toBe(true);
  });

  it("exports CSV and a real XLSX (text phone, numeric percent, no formulas)", async () => {
    await create(
      cookies["owner_a"]!,
      agent({ prefix: "", firstName: "=cmd|' /C calc'!A0", mobile: "01700112233" }),
    );
    const csv = await exportAgents(
      req("GET", "/?format=csv", { cookie: cookies["owner_a"] }),
      noParams,
    );
    expect(csv.headers.get("content-disposition")).toMatch(
      /sales-commission-agents-\d{4}-\d{2}-\d{2}\.csv/,
    );
    const text = new TextDecoder().decode(new Uint8Array(await csv.arrayBuffer()));
    expect(text).toContain(`"'=cmd`);
    expect(text).toContain("01700112233");
    const xlsx = await exportAgents(
      req("GET", "/?format=xlsx", { cookie: cookies["owner_a"] }),
      noParams,
    );
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    const sheet = strFromU8(
      unzipSync(new Uint8Array(await xlsx.arrayBuffer()))["xl/worksheets/sheet1.xml"]!,
    );
    expect(sheet).toContain('<t xml:space="preserve">01700112233</t>');
    expect(sheet).toMatch(/<c r="E\d+"><v>12\.5<\/v><\/c>/);
    expect(sheet).not.toContain("<f>");
    const ux = await exportUsers(
      req("GET", "/?format=xlsx", { cookie: cookies["owner_a"] }),
      noParams,
    );
    expect(ux.headers.get("content-disposition")).toMatch(/users-.*\.xlsx/);
  });
});
