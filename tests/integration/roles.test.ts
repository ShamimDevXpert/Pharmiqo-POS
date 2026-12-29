import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { GET as getMe } from "@/app/api/v1/me/route";
import { GET as listRoles, POST as postRole } from "@/app/api/v1/roles/route";
import {
  DELETE as deleteRole,
  GET as getRole,
  PATCH as patchRole,
} from "@/app/api/v1/roles/[id]/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, branch, membership, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Roles-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

let orgA: string;
let orgB: string;
const roleIds: Record<string, string> = {};
const cookies: Record<string, string> = {};
const memberIds: Record<string, string> = {};

type ErrBody = { error: { code: string; details?: unknown } };
type Role = {
  id: string;
  name: string;
  isSystem: boolean;
  userCount: number;
  manageable: boolean;
  permissions: string[];
  updatedAt: string;
};

async function login(username: string) {
  const res = await authPost(
    "/sign-in/username",
    { username, password: PASSWORD },
    { ip: freshIp() },
  );
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status}`);
  return cookieFrom(res);
}
function req(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.cookie) headers.cookie = opts.cookie;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const create = (cookie: string, body: unknown) =>
  postRole(req("POST", "/api/v1/roles", { cookie, body }), noParams);
const read = async (cookie: string, id: string) => {
  const res = await getRole(req("GET", "/", { cookie }), idParams(id));
  return { status: res.status, body: (await res.json()) as Role };
};
const patch = (cookie: string, id: string, body: unknown) =>
  patchRole(req("PATCH", "/", { cookie, body }), idParams(id));
const del = (cookie: string, id: string) =>
  deleteRole(req("DELETE", "/", { cookie }), idParams(id));

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, { name: "Pharmacy A", branches: [{ code: "A-MAIN", name: "A" }] })
  ).id;
  orgB = (
    await ensureOrganization(db, { name: "Pharmacy B", branches: [{ code: "B-MAIN", name: "B" }] })
  ).id;
  void branch;
  // A role administrator who is not an owner: roles.manage + users.view + dashboard.view only.
  const [ra] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Role Admin" })
    .returning();
  await db.insert(rolePermission).values(
    ["dashboard.view", "users.view", "roles.manage"].map((permission) => ({
      roleId: ra!.id,
      permission,
    })),
  );
  for (const r of await db.select().from(role))
    roleIds[`${r.organizationId === orgA ? "A" : "B"}:${r.name}`] = r.id;
  const staff = [
    { username: "owner_a", org: orgA, role: "Owner" },
    { username: "radmin_a", org: orgA, role: "Role Admin" },
    { username: "manager_a", org: orgA, role: "Manager" },
    { username: "cashier_a", org: orgA, role: "Cashier" },
    { username: "owner_b", org: orgB, role: "Owner" },
  ];
  for (const s of staff) {
    const u = await createStaff({
      organizationId: s.org,
      name: s.username,
      email: `${s.username}@example.test`,
      username: s.username,
      password: PASSWORD,
      roleName: s.role,
      allBranches: true,
    });
    memberIds[s.username] = u.membershipId;
    cookies[s.username] = await login(s.username);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("access", () => {
  it("roles.manage is required; list is org-scoped with user counts and catalog", async () => {
    expect((await listRoles(req("GET", "/api/v1/roles"), noParams)).status).toBe(401);
    expect(
      (await listRoles(req("GET", "/api/v1/roles", { cookie: cookies["manager_a"] }), noParams))
        .status,
    ).toBe(403);
    expect((await create(cookies["cashier_a"]!, { name: "X", permissions: [] })).status).toBe(403);
    const res = await listRoles(
      req("GET", "/api/v1/roles", { cookie: cookies["owner_a"] }),
      noParams,
    );
    const body = (await res.json()) as {
      items: { name: string; isSystem: boolean; userCount: number; manageable: boolean }[];
      catalog: { group: string; items: { key: string }[] }[];
    };
    expect(body.items[0]).toMatchObject({ name: "Owner", isSystem: true, manageable: false });
    expect(body.items.map((i) => i.name)).toEqual(["Owner", "Cashier", "Manager", "Role Admin"]);
    expect(body.items.find((i) => i.name === "Cashier")!.userCount).toBe(1);
    const keys = body.catalog.flatMap((g) => g.items.map((i) => i.key));
    expect(keys).toContain("roles.manage");
    expect(keys).toEqual(expect.arrayContaining(["settings.manage", "branches.manage"]));
    // Permissions for screens that do not exist yet are not offered.
    expect(keys).not.toContain("audit.view");
  });

  it("another organization's role is 404", async () => {
    expect((await read(cookies["owner_a"]!, roleIds["B:Cashier"]!)).status).toBe(404);
    expect(
      (
        await patch(cookies["owner_a"]!, roleIds["B:Cashier"]!, {
          name: "X",
          permissions: [],
          expectedUpdatedAt: new Date().toISOString(),
        })
      ).status,
    ).toBe(404);
    expect((await del(cookies["owner_a"]!, roleIds["B:Cashier"]!)).status).toBe(404);
  });
});

describe("create", () => {
  it("creates with permissions in catalog order and audits it", async () => {
    const res = await create(cookies["owner_a"]!, {
      name: "  Pharmacist ",
      permissions: ["users.view", "dashboard.view"],
    });
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const { body } = await read(cookies["owner_a"]!, id);
    expect(body).toMatchObject({
      name: "Pharmacist",
      permissions: ["dashboard.view", "users.view"],
    });
    const ev = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "role.created"), eq(auditEvent.entityId, id)));
    expect(ev).toHaveLength(1);
  });

  it("rejects duplicate names ignoring case, blank and unknown permissions", async () => {
    const dup = await create(cookies["owner_a"]!, { name: "pharmacist", permissions: [] });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as ErrBody).error.code).toBe("ROLE_NAME_TAKEN");
    const owner = await create(cookies["owner_a"]!, { name: "OWNER", permissions: [] });
    expect(owner.status).toBe(409);
    expect((await create(cookies["owner_a"]!, { name: "   ", permissions: [] })).status).toBe(422);
    const unk = await create(cookies["owner_a"]!, { name: "Z", permissions: ["sales.delete_all"] });
    expect(unk.status).toBe(422);
    // Same name in another organization is fine.
    expect(
      (await create(cookies["owner_b"]!, { name: "Pharmacist", permissions: [] })).status,
    ).toBe(201);
  });

  it("a non-owner cannot grant permissions they lack", async () => {
    const res = await create(cookies["radmin_a"]!, {
      name: "Sneaky",
      permissions: ["users.manage"],
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as ErrBody).error.code).toBe("ROLE_ESCALATION");
    const ok = await create(cookies["radmin_a"]!, { name: "Viewer", permissions: ["users.view"] });
    expect(ok.status).toBe(201);
  });
});

describe("edit", () => {
  it("system role, own role and stronger roles cannot be changed", async () => {
    const owner = (await read(cookies["owner_a"]!, roleIds["A:Owner"]!)).body;
    const sys = await patch(cookies["owner_a"]!, owner.id, {
      name: "Boss",
      permissions: [],
      expectedUpdatedAt: owner.updatedAt,
    });
    expect(((await sys.json()) as ErrBody).error.code).toBe("SYSTEM_ROLE");
    const own = (await read(cookies["radmin_a"]!, roleIds["A:Role Admin"]!)).body;
    expect(own.manageable).toBe(false);
    const o = await patch(cookies["radmin_a"]!, own.id, {
      name: own.name,
      permissions: [...own.permissions, "users.manage"],
      expectedUpdatedAt: own.updatedAt,
    });
    expect(((await o.json()) as ErrBody).error.code).toBe("OWN_ROLE");
    // Manager has audit.view, which Role Admin lacks.
    const mgr = (await read(cookies["radmin_a"]!, roleIds["A:Manager"]!)).body;
    expect(mgr.manageable).toBe(false);
    const m = await patch(cookies["radmin_a"]!, mgr.id, {
      name: "Manager",
      permissions: ["dashboard.view"],
      expectedUpdatedAt: mgr.updatedAt,
    });
    expect(((await m.json()) as ErrBody).error.code).toBe("ROLE_ESCALATION");
    expect((await del(cookies["radmin_a"]!, mgr.id)).status).toBe(403);
  });

  it("permission changes apply on the staff member's next request", async () => {
    const before = (await (
      await getMe(req("GET", "/", { cookie: cookies["cashier_a"] }), noParams)
    ).json()) as {
      permissions: string[];
    };
    expect(before.permissions.sort()).toEqual([
      "customers.manage",
      "customers.view",
      "dashboard.view",
      "pos.sell",
    ]);
    const r = (await read(cookies["owner_a"]!, roleIds["A:Cashier"]!)).body;
    const res = await patch(cookies["owner_a"]!, r.id, {
      name: "Cashier",
      permissions: [
        "dashboard.view",
        "customers.view",
        "customers.manage",
        "pos.sell",
        "users.view",
      ],
      expectedUpdatedAt: r.updatedAt,
    });
    expect(res.status).toBe(200);
    const after = (await (
      await getMe(req("GET", "/", { cookie: cookies["cashier_a"] }), noParams)
    ).json()) as {
      permissions: string[];
    };
    expect(after.permissions.sort()).toEqual([
      "customers.manage",
      "customers.view",
      "dashboard.view",
      "pos.sell",
      "users.view",
    ]);
    const [ev] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "role.updated"), eq(auditEvent.entityId, r.id)));
    expect(ev!.data).toMatchObject({ added: ["users.view"], removed: [] });
  });

  it("rename to a taken name → 409; stale version → 409 STALE", async () => {
    const r = (await read(cookies["owner_a"]!, roleIds["A:Cashier"]!)).body;
    const taken = await patch(cookies["owner_a"]!, r.id, {
      name: "manager",
      permissions: r.permissions,
      expectedUpdatedAt: r.updatedAt,
    });
    expect(((await taken.json()) as ErrBody).error.code).toBe("ROLE_NAME_TAKEN");
    const stale = await patch(cookies["owner_a"]!, r.id, {
      name: "Till",
      permissions: r.permissions,
      expectedUpdatedAt: new Date(Date.parse(r.updatedAt) - 1000).toISOString(),
    });
    expect(((await stale.json()) as ErrBody).error.code).toBe("STALE");
  });
});

describe("delete", () => {
  it("refuses a role in use, deletes an unused one and audits it", async () => {
    const inUse = await del(cookies["owner_a"]!, roleIds["A:Cashier"]!);
    expect(inUse.status).toBe(409);
    expect(((await inUse.json()) as ErrBody).error.code).toBe("ROLE_IN_USE");
    const res = await create(cookies["owner_a"]!, {
      name: "Temp",
      permissions: ["dashboard.view"],
    });
    const { id } = (await res.json()) as { id: string };
    const d = await del(cookies["owner_a"]!, id);
    expect(d.status).toBe(204);
    expect(await db.select().from(role).where(eq(role.id, id))).toHaveLength(0);
    expect(
      await db.select().from(rolePermission).where(eq(rolePermission.roleId, id)),
    ).toHaveLength(0);
    const ev = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "role.deleted"), eq(auditEvent.entityId, id)));
    expect(ev).toHaveLength(1);
  });

  it("the database still refuses deleting a role that gained a member after the check", async () => {
    const res = await create(cookies["owner_a"]!, { name: "Race", permissions: [] });
    const { id } = (await res.json()) as { id: string };
    await db
      .update(membership)
      .set({ roleId: id })
      .where(eq(membership.id, memberIds["manager_a"]!));
    // Bypass the count check by deleting directly: FK must refuse.
    await expect(db.delete(role).where(eq(role.id, id))).rejects.toMatchObject({
      cause: { code: "23503" },
    });
  });
});
