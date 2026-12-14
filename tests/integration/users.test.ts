import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { GET as getMe } from "@/app/api/v1/me/route";
import { GET as listUsers, POST as postUser } from "@/app/api/v1/users/route";
import { GET as getUser, PATCH as patchUser } from "@/app/api/v1/users/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/users/[id]/status/route";
import { GET as exportUsers } from "@/app/api/v1/users/export/route";
import { GET as getOptions } from "@/app/api/v1/users/options/route";
import { createStaff } from "@/server/auth/staff";
import { auditEvent, branch, membership, role, rolePermission, session } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Users-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

let orgA: string;
let orgB: string;
const branchIds: Record<string, string> = {};
const roleIds: Record<string, string> = {};
const cookies: Record<string, string> = {};
const memberIds: Record<string, string> = {};

async function signIn(username: string, password = PASSWORD) {
  return authPost("/sign-in/username", { username, password }, { ip: freshIp() });
}
async function login(username: string, password = PASSWORD) {
  const res = await signIn(username, password);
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

type ErrBody = { error: { code: string; details?: unknown } };
type Detail = {
  id: string;
  userId: string;
  username: string;
  name: string;
  email: string;
  status: string;
  loginEnabled: boolean;
  allBranches: boolean;
  commissionBp: number;
  maxDiscountBp: number | null;
  role: { id: string; name: string };
  branches: { id: string; code: string }[];
  updatedAt: string;
  hasPassword: boolean;
  prefix: string | null;
  firstName: string;
  lastName: string | null;
  mobile: string | null;
};

function newUser(over: Record<string, unknown> = {}) {
  return {
    prefix: "Mr",
    firstName: "Rahim",
    lastName: "Uddin",
    email: `rahim${Math.random().toString(36).slice(2, 8)}@example.test`,
    mobile: "01712345678",
    isActive: true,
    loginEnabled: true,
    username: "",
    password: "Rahim-Pass-1",
    confirmPassword: "Rahim-Pass-1",
    roleId: roleIds["A:Cashier"],
    allBranches: false,
    branchIds: [branchIds["A-MAIN"]],
    commissionPercent: "2.5",
    maxDiscountPercent: "10",
    ...over,
  };
}

async function create(cookie: string, body: Record<string, unknown>) {
  return postUser(req("POST", "/api/v1/users", { cookie, body }), noParams);
}
async function detail(cookie: string, id: string): Promise<Detail> {
  const res = await getUser(req("GET", `/api/v1/users/${id}`, { cookie }), idParams(id));
  expect(res.status).toBe(200);
  return (await res.json()) as Detail;
}
function editBody(d: Detail, over: Record<string, unknown> = {}) {
  return {
    prefix: d.prefix ?? "",
    firstName: d.firstName,
    lastName: d.lastName ?? "",
    email: d.email,
    mobile: d.mobile ?? "",
    isActive: d.status === "active",
    loginEnabled: d.loginEnabled,
    username: d.username,
    password: "",
    confirmPassword: "",
    roleId: d.role.id,
    allBranches: d.allBranches,
    branchIds: d.branches.map((b) => b.id),
    commissionPercent: String(d.commissionBp / 100),
    maxDiscountPercent: d.maxDiscountBp === null ? "" : String(d.maxDiscountBp / 100),
    expectedUpdatedAt: d.updatedAt,
    ...over,
  };
}
function editBodyParsed(d: {
  prefix: string | null;
  firstName: string;
  lastName: string | null;
  email: string;
  mobile: string | null;
  status: string;
  loginEnabled: boolean;
  username: string | null;
  role: { id: string };
  allBranches: boolean;
  branches: { id: string }[];
  commissionBp: number;
  maxDiscountBp: number | null;
  updatedAt: string;
}) {
  return {
    prefix: d.prefix,
    firstName: d.firstName,
    lastName: d.lastName,
    email: d.email,
    mobile: d.mobile,
    isActive: d.status === "active",
    loginEnabled: d.loginEnabled,
    username: d.username,
    password: undefined,
    confirmPassword: undefined,
    roleId: d.role.id,
    allBranches: d.allBranches,
    branchIds: d.branches.map((b) => b.id),
    commissionPercent: d.commissionBp,
    maxDiscountPercent: d.maxDiscountBp,
    expectedUpdatedAt: d.updatedAt,
  };
}
async function patch(cookie: string, id: string, body: Record<string, unknown>) {
  return patchUser(req("PATCH", `/api/v1/users/${id}`, { cookie, body }), idParams(id));
}

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, {
      name: "Pharmacy A",
      branches: [
        { code: "A-MAIN", name: "A Main" },
        { code: "A-NORTH", name: "A North" },
        { code: "A-OLD", name: "A Old" },
      ],
    })
  ).id;
  orgB = (
    await ensureOrganization(db, { name: "Pharmacy B", branches: [{ code: "B-MAIN", name: "B" }] })
  ).id;
  for (const b of await db.select().from(branch)) branchIds[b.code] = b.id;
  await db.update(branch).set({ isActive: false }).where(eq(branch.code, "A-OLD"));

  // A non-owner who may manage users but holds only A-NORTH and few permissions (a superset of
  // the default Cashier role, so Cashier is assignable and Manager is not).
  const [sup] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Supervisor" })
    .returning();
  await db
    .insert(rolePermission)
    .values(
      [
        "dashboard.view",
        "users.view",
        "users.manage",
        "customers.view",
        "customers.manage",
        "pos.sell",
      ].map((permission) => ({ roleId: sup!.id, permission })),
    );
  for (const r of await db.select().from(role))
    roleIds[`${r.organizationId === orgA ? "A" : "B"}:${r.name}`] = r.id;

  const staff = [
    { username: "owner_a", org: orgA, role: "Owner", all: true, branches: [] as string[] },
    { username: "owner2_a", org: orgA, role: "Owner", all: true, branches: [] },
    { username: "sup_a", org: orgA, role: "Supervisor", all: false, branches: ["A-NORTH"] },
    { username: "manager_a", org: orgA, role: "Manager", all: true, branches: [] },
    { username: "owner_b", org: orgB, role: "Owner", all: true, branches: [] },
  ];
  for (const s of staff) {
    const u = await createStaff({
      organizationId: s.org,
      name: `${s.username} Person`,
      email: `${s.username}@example.test`,
      username: s.username,
      password: PASSWORD,
      roleName: s.role,
      allBranches: s.all,
      branchIds: s.branches.map((c) => branchIds[c]!),
    });
    memberIds[s.username] = u.membershipId;
    cookies[s.username] = await login(s.username);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("permissions", () => {
  it("401 signed out, 403 without users.manage, list is org-scoped", async () => {
    expect((await listUsers(req("GET", "/api/v1/users"), noParams)).status).toBe(401);
    const denied = await create(cookies["manager_a"]!, newUser());
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as ErrBody).error.code).toBe("FORBIDDEN");

    const res = await listUsers(
      req("GET", "/api/v1/users?pageSize=100", { cookie: cookies["manager_a"] }),
      noParams,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { username: string }[]; total: number };
    expect(body.items.map((i) => i.username)).not.toContain("owner_b");
    expect(body.items.map((i) => i.username)).toContain("owner_a");
  });

  it("another organization's user is 404, as is a malformed id", async () => {
    const res = await getUser(
      req("GET", "/", { cookie: cookies["owner_a"] }),
      idParams(memberIds["owner_b"]!),
    );
    expect(res.status).toBe(404);
    const bad = await getUser(req("GET", "/", { cookie: cookies["owner_a"] }), idParams("x"));
    expect(bad.status).toBe(404);
  });
});

describe("create", () => {
  it("creates with auto username, profile, basis points and an audit event; user can sign in", async () => {
    const body = newUser();
    const res = await create(cookies["owner_a"]!, body);
    expect(res.status).toBe(201);
    const { id, username } = (await res.json()) as { id: string; username: string };
    expect(username).toMatch(/^rahim\d{4}$/);
    const d = await detail(cookies["owner_a"]!, id);
    expect(d).toMatchObject({
      name: "Mr Rahim Uddin",
      email: body.email,
      status: "active",
      loginEnabled: true,
      commissionBp: 250,
      maxDiscountBp: 1000,
      hasPassword: true,
    });
    expect(d.branches.map((b) => b.code)).toEqual(["A-MAIN"]);
    const audits = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "staff.created"), eq(auditEvent.entityId, d.userId)));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0]!.data)).not.toContain("Rahim-Pass-1");
    expect((await signIn(username, "Rahim-Pass-1")).status).toBe(200);
  });

  it("rejects duplicate e-mail (any case) and username with 409", async () => {
    const e = await create(cookies["owner_a"]!, newUser({ email: "OWNER_A@example.test" }));
    expect(e.status).toBe(409);
    expect(((await e.json()) as ErrBody).error.code).toBe("EMAIL_TAKEN");
    const u = await create(cookies["owner_a"]!, newUser({ username: "Owner_A" }));
    expect(u.status).toBe(409);
    expect(((await u.json()) as ErrBody).error.code).toBe("USERNAME_TAKEN");
  });

  it("validates fields with 422 and field paths", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ firstName: "" }, "firstName"],
      [{ email: "nope" }, "email"],
      [{ mobile: "12345" }, "mobile"],
      [{ username: "bad-name" }, "username"],
      [{ password: "short", confirmPassword: "short" }, "password"],
      [{ confirmPassword: "Different-1" }, "confirmPassword"],
      [{ password: "", confirmPassword: "" }, "password"],
      [{ commissionPercent: "100.01" }, "commissionPercent"],
      [{ maxDiscountPercent: "-1" }, "maxDiscountPercent"],
      [{ commissionPercent: "1.234" }, "commissionPercent"],
      [{ branchIds: [] }, "branchIds"],
      [{ roleId: "not-a-uuid" }, "roleId"],
    ];
    for (const [over, path] of cases) {
      const res = await create(cookies["owner_a"]!, newUser(over));
      expect(res.status, JSON.stringify(over)).toBe(422);
      const details = ((await res.json()) as ErrBody).error.details as { path: string }[];
      expect(
        details.map((d) => d.path),
        JSON.stringify(over),
      ).toContain(path);
    }
  });

  it("refuses closed, foreign and unknown branches and foreign roles", async () => {
    for (const b of [branchIds["A-OLD"], branchIds["B-MAIN"], crypto.randomUUID()]) {
      const res = await create(cookies["owner_a"]!, newUser({ branchIds: [b] }));
      expect(res.status).toBe(422);
      expect(((await res.json()) as ErrBody).error.code).toBe("INVALID_BRANCH");
    }
    const res = await create(cookies["owner_a"]!, newUser({ roleId: roleIds["B:Cashier"] }));
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrBody).error.code).toBe("INVALID_ROLE");
  });

  it("no-login staff needs no password and cannot sign in", async () => {
    const res = await create(
      cookies["owner_a"]!,
      newUser({ loginEnabled: false, username: "nologin_a", password: "", confirmPassword: "" }),
    );
    expect(res.status).toBe(201);
    expect((await signIn("nologin_a", "anything-123")).status).toBe(401);
  });
});

describe("escalation guards", () => {
  it("non-owner cannot grant Owner or a role with more permissions", async () => {
    for (const r of ["A:Owner", "A:Manager"]) {
      const res = await create(
        cookies["sup_a"]!,
        newUser({ roleId: roleIds[r], branchIds: [branchIds["A-NORTH"]] }),
      );
      expect(res.status, r).toBe(403);
      expect(((await res.json()) as ErrBody).error.code).toBe("ROLE_ESCALATION");
    }
    const ok = await create(
      cookies["sup_a"]!,
      newUser({ roleId: roleIds["A:Cashier"], branchIds: [branchIds["A-NORTH"]] }),
    );
    expect(ok.status).toBe(201);
  });

  it("non-all-locations actor cannot grant All Locations or branches they lack", async () => {
    const all = await create(cookies["sup_a"]!, newUser({ allBranches: true, branchIds: [] }));
    expect(all.status).toBe(403);
    expect(((await all.json()) as ErrBody).error.code).toBe("BRANCH_ESCALATION");
    const other = await create(cookies["sup_a"]!, newUser({ branchIds: [branchIds["A-MAIN"]] }));
    expect(other.status).toBe(403);
  });

  it("options only list assignable roles and the actor's branches", async () => {
    const res = await getOptions(req("GET", "/", { cookie: cookies["sup_a"] }), noParams);
    const body = (await res.json()) as {
      roles: { name: string }[];
      branches: { code: string }[];
      canGrantAllBranches: boolean;
    };
    expect(body.roles.map((r) => r.name).sort()).toEqual(["Cashier", "Supervisor"]);
    expect(body.branches.map((b) => b.code)).toEqual(["A-NORTH"]);
    expect(body.canGrantAllBranches).toBe(false);
  });

  it("non-owner cannot edit an owner", async () => {
    const d = await detail(cookies["owner_a"]!, memberIds["owner2_a"]!);
    const res = await patch(cookies["sup_a"]!, d.id, editBody(d));
    expect(res.status).toBe(403);
  });

  it("nobody can change their own role, status, login or locations", async () => {
    const d = await detail(cookies["owner_a"]!, memberIds["owner_a"]!);
    for (const over of [
      { isActive: false },
      { loginEnabled: false },
      { roleId: roleIds["A:Cashier"] },
      { allBranches: false, branchIds: [branchIds["A-MAIN"]] },
    ]) {
      const res = await patch(cookies["owner_a"]!, d.id, editBody(d, over));
      expect(res.status, JSON.stringify(over)).toBe(403);
      expect(((await res.json()) as ErrBody).error.code).toBe("SELF_CHANGE");
    }
    const ok = await patch(cookies["owner_a"]!, d.id, editBody(d, { firstName: "Owner" }));
    expect(ok.status).toBe(200);
  });

  it("two owners removing each other at the same time leaves one owner (LAST_OWNER)", async () => {
    const orgC = (
      await ensureOrganization(db, {
        name: "Pharmacy C",
        branches: [{ code: "C-MAIN", name: "C" }],
      })
    ).id;
    const [cCashier] = await db
      .select()
      .from(role)
      .where(and(eq(role.organizationId, orgC), eq(role.name, "Cashier")));
    const ids: Record<string, string> = {};
    const ck: Record<string, string> = {};
    for (const u of ["c_one", "c_two"]) {
      const s2 = await createStaff({
        organizationId: orgC,
        name: u,
        email: `${u}@example.test`,
        username: u,
        password: PASSWORD,
        roleName: "Owner",
        allBranches: true,
      });
      ids[u] = s2.membershipId;
      ck[u] = await login(u);
    }
    const one = await detail(ck["c_one"]!, ids["c_one"]!);
    const two = await detail(ck["c_two"]!, ids["c_two"]!);
    const [a, b] = await Promise.all([
      patch(ck["c_one"]!, two.id, editBody(two, { roleId: cCashier!.id })),
      patch(ck["c_two"]!, one.id, editBody(one, { roleId: cCashier!.id })),
    ]);
    const statuses = [a.status, b.status].sort();
    // Either the second request sees the first's change (LAST_OWNER) or its actor was already
    // demoted and loses users.manage (403). Never both succeed.
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const owners = await db
      .select({ id: membership.id })
      .from(membership)
      .innerJoin(role, eq(role.id, membership.roleId))
      .where(and(eq(membership.organizationId, orgC), eq(role.isSystem, true)));
    expect(owners).toHaveLength(1);
  });

  it("LAST_OWNER: disabling the only other active owner is refused by the locked recount", async () => {
    // org D: d_one (owner, acting), d_two (owner). d_one's own membership is made non-login
    // *after* its request context is loaded, so d_two is the last active owner when the write runs.
    const orgD = (
      await ensureOrganization(db, {
        name: "Pharmacy D",
        branches: [{ code: "D-MAIN", name: "D" }],
      })
    ).id;
    const made: Record<string, string> = {};
    for (const u of ["d_one", "d_two"]) {
      made[u] = (
        await createStaff({
          organizationId: orgD,
          name: u,
          email: `${u}@example.test`,
          username: u,
          password: PASSWORD,
          roleName: "Owner",
          allBranches: true,
        })
      ).membershipId;
    }
    const { loadStaffContext } = await import("@/server/auth/context");
    const { updateUser, getStaff } = await import("@/server/domain/users");
    const cookie = await login("d_one");
    const ctx = await loadStaffContext(new Headers({ cookie }), undefined);
    expect(ctx).not.toBeNull();
    await db
      .update(membership)
      .set({ loginEnabled: false })
      .where(eq(membership.id, made["d_one"]!));
    const two = await getStaff(ctx!, made["d_two"]!);
    await expect(
      updateUser(ctx!, two.id, {
        ...editBodyParsed(two),
        isActive: false,
      }),
    ).rejects.toMatchObject({ code: "LAST_OWNER", status: 409 });
  });
});

describe("edit, disable, enable, password reset", () => {
  let id: string;
  let username: string;
  beforeAll(async () => {
    const res = await create(
      cookies["owner_a"]!,
      newUser({ username: "edit_me", password: "Edit-Pass-1", confirmPassword: "Edit-Pass-1" }),
    );
    ({ id, username } = (await res.json()) as { id: string; username: string });
  });

  it("edits profile, role and locations with an audit of changed field names only", async () => {
    const d = await detail(cookies["owner_a"]!, id);
    const res = await patch(
      cookies["owner_a"]!,
      id,
      editBody(d, {
        firstName: "Karim",
        mobile: "+8801812345678",
        roleId: roleIds["A:Manager"],
        branchIds: [branchIds["A-MAIN"], branchIds["A-NORTH"]],
        commissionPercent: "0",
      }),
    );
    expect(res.status).toBe(200);
    const after = (await res.json()) as Detail;
    expect(after.role.name).toBe("Manager");
    expect(after.branches.map((b) => b.code).sort()).toEqual(["A-MAIN", "A-NORTH"]);
    expect(after.commissionBp).toBe(0);
    const [ev] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "staff.updated"), eq(auditEvent.entityId, d.userId)));
    const fields = (ev!.data as { fields: string[] }).fields;
    expect(fields).toEqual(
      expect.arrayContaining(["firstName", "mobile", "role", "branches", "commission"]),
    );
    expect(JSON.stringify(ev!.data)).not.toContain("01812345678");
  });

  it("stale expectedUpdatedAt → 409 STALE", async () => {
    const d = await detail(cookies["owner_a"]!, id);
    const old = { ...d, updatedAt: new Date(Date.parse(d.updatedAt) - 60000).toISOString() };
    const res = await patch(cookies["owner_a"]!, id, editBody(old, { firstName: "Late" }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as ErrBody).error.code).toBe("STALE");
  });

  it("disable ends sessions at once and blocks sign-in; enable restores it", async () => {
    const userCookie = await login(username, "Edit-Pass-1");
    const d = await detail(cookies["owner_a"]!, id);
    const res = await putStatus(
      req("PUT", "/", {
        cookie: cookies["owner_a"],
        body: { active: false, expectedUpdatedAt: d.updatedAt },
      }),
      idParams(id),
    );
    expect(res.status).toBe(200);
    expect(await db.select().from(session).where(eq(session.userId, d.userId))).toHaveLength(0);
    expect((await getMe(req("GET", "/", { cookie: userCookie }), noParams)).status).toBe(401);
    expect((await signIn(username, "Edit-Pass-1")).status).toBe(403);
    const d2 = await detail(cookies["owner_a"]!, id);
    const en = await putStatus(
      req("PUT", "/", {
        cookie: cookies["owner_a"],
        body: { active: true, expectedUpdatedAt: d2.updatedAt },
      }),
      idParams(id),
    );
    expect(en.status).toBe(200);
    expect((await signIn(username, "Edit-Pass-1")).status).toBe(200);
    const actions = (
      await db.select().from(auditEvent).where(eq(auditEvent.entityId, d.userId))
    ).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["staff.disabled", "staff.enabled"]));
  });

  it("login off ends sessions; password reset ends sessions and only the new password works", async () => {
    const userCookie = await login(username, "Edit-Pass-1");
    const d = await detail(cookies["owner_a"]!, id);
    const res = await patch(
      cookies["owner_a"]!,
      id,
      editBody(d, { password: "New-Pass-2026", confirmPassword: "New-Pass-2026" }),
    );
    expect(res.status).toBe(200);
    expect((await getMe(req("GET", "/", { cookie: userCookie }), noParams)).status).toBe(401);
    expect((await signIn(username, "Edit-Pass-1")).status).toBe(401);
    expect((await signIn(username, "New-Pass-2026")).status).toBe(200);

    const c2 = await login(username, "New-Pass-2026");
    const d2 = await detail(cookies["owner_a"]!, id);
    const off = await patch(cookies["owner_a"]!, id, editBody(d2, { loginEnabled: false }));
    expect(off.status).toBe(200);
    expect((await getMe(req("GET", "/", { cookie: c2 }), noParams)).status).toBe(401);
    expect((await signIn(username, "New-Pass-2026")).status).toBe(403);
  });

  it("turning login on for a no-login user requires a password", async () => {
    const res = await create(
      cookies["owner_a"]!,
      newUser({ loginEnabled: false, username: "later_login", password: "", confirmPassword: "" }),
    );
    const { id: lid } = (await res.json()) as { id: string };
    const d = await detail(cookies["owner_a"]!, lid);
    const noPw = await patch(cookies["owner_a"]!, lid, editBody(d, { loginEnabled: true }));
    expect(noPw.status).toBe(422);
    expect(((await noPw.json()) as ErrBody).error.code).toBe("PASSWORD_REQUIRED");
    const ok = await patch(
      cookies["owner_a"]!,
      lid,
      editBody(d, {
        loginEnabled: true,
        password: "Later-Pass-1",
        confirmPassword: "Later-Pass-1",
      }),
    );
    expect(ok.status).toBe(200);
    expect((await signIn("later_login", "Later-Pass-1")).status).toBe(200);
  });
});

describe("list and export", () => {
  it("searches, sorts and paginates", async () => {
    const page = async (qs: string) =>
      (await (
        await listUsers(req("GET", `/api/v1/users?${qs}`, { cookie: cookies["owner_a"] }), noParams)
      ).json()) as { items: { username: string; status: string }[]; total: number };
    const all = await page("pageSize=100");
    const p1 = await page("pageSize=10&page=1&sort=username");
    expect(p1.items).toHaveLength(Math.min(10, all.total));
    expect(p1.items.map((i) => i.username)).toEqual([...p1.items.map((i) => i.username)].sort());
    const search = await page("q=owner2");
    expect(search.items.map((i) => i.username)).toEqual(["owner2_a"]);
    const literal = await page("q=%25");
    expect(literal.total).toBe(0); // % is matched literally, not as a wildcard
    const disabled = await page("status=disabled&pageSize=100");
    expect(disabled.items.every((i) => i.status === "disabled")).toBe(true);
    const bad = await listUsers(
      req("GET", "/api/v1/users?pageSize=7", { cookie: cookies["owner_a"] }),
      noParams,
    );
    expect(bad.status).toBe(422);
  });

  it("exports CSV with BOM and neutralised formula cells", async () => {
    await create(
      cookies["owner_a"]!,
      newUser({ prefix: "", firstName: "=HYPERLINK(1)", username: "formula_user" }),
    );
    const res = await exportUsers(req("GET", "/", { cookie: cookies["owner_a"] }), noParams);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain(`"'=HYPERLINK(1)`);
    expect(text).not.toContain("owner_b");
  });
});
