import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postClose } from "@/app/api/v1/registers/[id]/close/route";
import { GET as getOne } from "@/app/api/v1/registers/[id]/route";
import { GET as getCurrent } from "@/app/api/v1/registers/current/route";
import { GET as getList, POST as postOpen } from "@/app/api/v1/registers/route";
import { businessDate } from "@/lib/dates";
import { SYSTEM_ROLES } from "@/server/auth/permissions";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { registerUsers } from "@/server/domain/registers";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Register-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const userIds: Record<string, string> = {};
const TODAY = businessDate(new Date());

type Register = {
  id: string;
  status: "open" | "closed";
  branchId: string;
  branchName: string;
  openedById: string;
  openedByName: string;
  openedAt: string;
  openingCash: number;
  openingNote: string | null;
  expectedCash: number;
  closedByName: string | null;
  closedAt: string | null;
  countedCash: number | null;
  difference: number | null;
  cardSlips: number | null;
  cheques: number | null;
  closingNote: string | null;
  mine: boolean;
};
type List = { items: Register[]; total: number; all: boolean };
type Problem = { error: { code: string; message: string; details?: { path: string }[] } };

function req(method: string, path: string, opts: { who?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) headers.cookie = cookies[opts.who]!;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const open = (who: string | undefined, body: unknown) =>
  postOpen(req("POST", "/api/v1/registers", { who, body }), noParams);
const close = (who: string | undefined, id: string, body: unknown) =>
  postClose(req("POST", `/api/v1/registers/${id}/close`, { who, body }), idParams(id));
const one = (who: string | undefined, id: string) =>
  getOne(req("GET", `/api/v1/registers/${id}`, { who }), idParams(id));
const current = (who: string | undefined) =>
  getCurrent(req("GET", "/api/v1/registers/current", { who }), noParams);
const list = async (who: string, query = "") => {
  const res = await getList(req("GET", `/api/v1/registers?${query}`, { who }), noParams);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as List;
};
const opened = async (who: string, branchCode: string, openingCash: string, note?: string) => {
  const res = await open(who, { branchId: branches[branchCode], openingCash, note });
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Register;
};
// Closing short of the expected cash needs a reason, so the default closing carries one.
const closing = { countedCash: "0", cardSlips: "0", cheques: "0", note: "Drawer not counted" };
const fields = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(422);
  return ((await res.json()) as Problem).error.details!.map((d) => d.path).sort();
};
const code = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error.code;
};
const usersSeenBy = async (who: string) => {
  const ctx = (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;
  return (await registerUsers(ctx)).map((u) => u.name);
};
const registerCount = async () =>
  Number((await sql<{ n: string }[]>`select count(*) n from cash_register`)[0]!.n);

beforeAll(async () => {
  await resetTestDatabase();
  const orgA = (
    await ensureOrganization(db, {
      name: "A",
      branches: [
        { code: "A1", name: "Main" },
        { code: "A2", name: "Second" },
      ],
    })
  ).id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  for (const b of await db.select().from(branch)) branches[b.code] = b.id;
  const [viewer] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Viewer" })
    .returning();
  await db.insert(rolePermission).values({ roleId: viewer!.id, permission: "dashboard.view" });
  // Sees every register of their locations but has no register of their own.
  const [auditor] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Auditor" })
    .returning();
  await db.insert(rolePermission).values({ roleId: auditor!.id, permission: "registers.manage" });
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a1", orgA, "Manager", "A1"],
    ["cashier_a", orgA, "Cashier", null],
    ["cashier2_a1", orgA, "Cashier", "A1"],
    ["racer_a", orgA, "Cashier", null],
    ["auditor_a1", orgA, "Auditor", "A1"],
    ["viewer_a", orgA, "Viewer", null],
    ["owner_b", orgB, "Owner", null],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: PASSWORD,
      roleName,
      allBranches: only === null,
      branchIds: only ? [branches[only]!] : [],
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  for (const u of await sql<{ id: string; username: string }[]>`select id, username from "user"`) {
    userIds[u.username] = u.id;
  }
});

afterAll(async () => {
  await sql.end();
});

describe("cash registers (M05.01)", () => {
  it("default roles: cashiers use a register, managers also manage them", () => {
    expect(SYSTEM_ROLES.Cashier.permissions).toContain("pos.sell");
    expect(SYSTEM_ROLES.Cashier.permissions).not.toContain("registers.manage");
    expect(SYSTEM_ROLES.Manager.permissions).toEqual(
      expect.arrayContaining(["pos.sell", "registers.manage"]),
    );
  });

  it("refuses the signed-out and those without the permission", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const body = { branchId: branches.A1, openingCash: "10" };
    expect(await code(await open(undefined, body), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await current(undefined), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await one(undefined, id), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await close(undefined, id, closing), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await getList(req("GET", "/api/v1/registers"), noParams), 401)).toBe(
      "UNAUTHENTICATED",
    );
    expect(await code(await open("viewer_a", body), 403)).toBe("FORBIDDEN");
    expect(await code(await current("viewer_a"), 403)).toBe("FORBIDDEN");
    expect(await code(await one("viewer_a", id), 403)).toBe("FORBIDDEN");
    expect(await code(await close("viewer_a", id, closing), 403)).toBe("FORBIDDEN");
    expect(
      await code(
        await getList(req("GET", "/api/v1/registers", { who: "viewer_a" }), noParams),
        403,
      ),
    ).toBe("FORBIDDEN");
    // Managing registers is not having one.
    expect(await code(await open("auditor_a1", body), 403)).toBe("FORBIDDEN");
    expect(await code(await current("auditor_a1"), 403)).toBe("FORBIDDEN");
    // A request from another site is refused before anything else.
    const foreign = new Request(`${ORIGIN}/api/v1/registers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        cookie: cookies.cashier_a!,
      },
      body: JSON.stringify(body),
    });
    expect(await code(await postOpen(foreign, noParams), 403)).toBe("CSRF");
    expect(await registerCount()).toBe(0);
  });

  it("checks what is typed when opening", async () => {
    const ok = { branchId: branches.A1, openingCash: "10" };
    for (const openingCash of ["", " ", "-1", "1.234", "abc", "100000000.00", "1e3", null]) {
      expect(
        await fields(await open("cashier_a", { ...ok, openingCash })),
        String(openingCash),
      ).toEqual(["openingCash"]);
    }
    expect(await fields(await open("cashier_a", { openingCash: "10" }))).toEqual(["branchId"]);
    expect(await fields(await open("cashier_a", { ...ok, branchId: "main" }))).toEqual([
      "branchId",
    ]);
    // Another business's location, and a location the user does not work in.
    expect(await fields(await open("cashier_a", { ...ok, branchId: branches.B1 }))).toEqual([
      "branchId",
    ]);
    expect(await fields(await open("cashier2_a1", { ...ok, branchId: branches.A2 }))).toEqual([
      "branchId",
    ]);
    expect(await fields(await open("cashier_a", { ...ok, note: "x".repeat(301) }))).toEqual([
      "note",
    ]);
    expect(await registerCount()).toBe(0);
  });

  it("opens one register per user and shows what the drawer should hold", async () => {
    const r = await opened("cashier_a", "A1", " 500.50 ", "  Float from the safe ");
    expect(r).toMatchObject({
      status: "open",
      branchId: branches.A1,
      branchName: "Main",
      openedByName: "cashier_a",
      openingCash: 50050,
      openingNote: "Float from the safe",
      expectedCash: 50050,
      closedByName: null,
      closedAt: null,
      countedCash: null,
      difference: null,
      cardSlips: null,
      cheques: null,
      closingNote: null,
      mine: true,
    });
    expect(Math.abs(Date.now() - new Date(r.openedAt).getTime())).toBeLessThan(60_000);
    expect(
      ((await (await current("cashier_a")).json()) as { register: Register }).register,
    ).toEqual(r);
    expect(
      ((await (await current("cashier2_a1")).json()) as { register: null }).register,
    ).toBeNull();
    // A second one is refused, at this location and at another.
    for (const branchCode of ["A1", "A2"]) {
      const again = await open("cashier_a", { branchId: branches[branchCode], openingCash: "1" });
      expect(await code(again, 409)).toBe("REGISTER_OPEN");
    }
    expect(await registerCount()).toBe(1);
    const audit = await sql<{ action: string; data: { openingCash: number } }[]>`
      select action, data from audit_event where entity_type = 'cash_register' and entity_id = ${r.id}`;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "register.opened", data: { openingCash: 50050 } });
    // An empty drawer is a valid start; a note of spaces is no note.
    const empty = await opened("owner_a", "A2", "0", "   ");
    expect(empty).toMatchObject({ openingCash: 0, expectedCash: 0, openingNote: null });
  });

  it("lets only one of several simultaneous openings through", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        open("racer_a", { branchId: branches[i % 2 ? "A1" : "A2"], openingCash: String(i + 1) }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(((await r.json()) as Problem).error.code).toBe("REGISTER_OPEN");
    }
    const mine = await sql`select id from cash_register where opened_by = ${userIds.racer_a!}`;
    expect(mine).toHaveLength(1);
  });

  it("shows a register to its user and to managers of its location only", async () => {
    const mine = ((await (await current("cashier_a")).json()) as { register: Register }).register;
    const ownerReg = ((await (await current("owner_a")).json()) as { register: Register }).register;
    expect((await one("cashier_a", mine.id)).status).toBe(200);
    expect(await code(await one("cashier2_a1", mine.id), 404)).toBe("NOT_FOUND");
    expect(await code(await one("owner_b", mine.id), 404)).toBe("NOT_FOUND");
    const seen = (await (await one("manager_a1", mine.id)).json()) as Register;
    expect(seen).toMatchObject({ id: mine.id, mine: false, openedByName: "cashier_a" });
    expect((await one("auditor_a1", mine.id)).status).toBe(200);
    // The owner's register is at the second location, where this manager does not work.
    expect(await code(await one("manager_a1", ownerReg.id), 404)).toBe("NOT_FOUND");
    expect(await code(await one("cashier_a", "not-an-id"), 404)).toBe("NOT_FOUND");

    const own = await list("cashier_a");
    expect(own.all).toBe(false);
    expect(own.items.map((r) => r.id)).toEqual([mine.id]);
    expect((await list("cashier2_a1")).total).toBe(0);
    expect((await list("owner_b")).total).toBe(0);
    const all = await list("owner_a");
    expect(all.all).toBe(true);
    expect(all.total).toBe(3);
    const managed = await list("manager_a1");
    expect(managed.items.every((r) => r.branchName === "Main")).toBe(true);
    expect(managed.total).toBe(all.items.filter((r) => r.branchId === branches.A1).length);
    // The user filter offers only the users whose registers the caller may see.
    expect(await usersSeenBy("owner_a")).toEqual(["cashier_a", "owner_a", "racer_a"]);
    expect(await usersSeenBy("manager_a1")).toEqual(
      [...new Set(managed.items.map((r) => r.openedByName))].sort(),
    );
    expect(await usersSeenBy("manager_a1")).not.toContain("owner_a");
    expect(await usersSeenBy("cashier_a")).toEqual(["cashier_a"]);
    expect(await usersSeenBy("owner_b")).toEqual([]);
    await expect(usersSeenBy("viewer_a")).rejects.toThrow(/permission/);
    // Filters.
    expect(
      (await list("owner_a", `branch=${branches.A2}`)).items.every(
        (r) => r.branchName === "Second",
      ),
    ).toBe(true);
    expect((await list("owner_a", `user=${userIds.cashier_a}`)).items.map((r) => r.id)).toEqual([
      mine.id,
    ]);
    expect((await list("owner_a", "status=closed")).total).toBe(0);
    expect((await list("owner_a", "status=open")).total).toBe(3);
    expect((await list("owner_a", `from=${TODAY}&to=${TODAY}`)).total).toBe(3);
    expect((await list("owner_a", "to=2020-01-01")).total).toBe(0);
    expect((await list("owner_a", "from=2999-01-01")).total).toBe(0);
    // A manager cannot reach another location by asking for it; filters cannot widen what is seen.
    expect((await list("manager_a1", `branch=${branches.A2}`)).total).toBe(0);
    expect((await list("cashier_a", `user=${userIds.owner_a}`)).total).toBe(0);
    // Sort and paging.
    const byOpening = await list("owner_a", "sort=opening&dir=asc");
    expect(byOpening.items.map((r) => r.openingCash)).toEqual(
      [...byOpening.items.map((r) => r.openingCash)].sort((a, b) => a - b),
    );
    expect(byOpening.items[0]!.openingCash).toBe(0);
    const paged = await list("owner_a", "sort=opening&dir=desc&pageSize=10&page=1");
    expect(paged.items[0]!.openingCash).toBe(50050);
    for (const bad of ["status=x", "branch=1", "from=14-12-2026", "pageSize=7", "sort=id"]) {
      const res = await getList(
        req("GET", `/api/v1/registers?${bad}`, { who: "owner_a" }),
        noParams,
      );
      expect(res.status, bad).toBe(422);
    }
  });

  it("checks what is typed when closing", async () => {
    const mine = ((await (await current("cashier_a")).json()) as { register: Register }).register;
    for (const countedCash of ["", "-1", "1.234", "abc", "100000000.00", null]) {
      expect(await fields(await close("cashier_a", mine.id, { ...closing, countedCash }))).toEqual([
        "countedCash",
      ]);
    }
    for (const n of ["", "-1", "1.5", "10000", "abc", null]) {
      expect(await fields(await close("cashier_a", mine.id, { ...closing, cardSlips: n }))).toEqual(
        ["cardSlips"],
      );
      expect(await fields(await close("cashier_a", mine.id, { ...closing, cheques: n }))).toEqual([
        "cheques",
      ]);
    }
    expect(await fields(await close("cashier_a", mine.id, {}))).toEqual([
      "cardSlips",
      "cheques",
      "countedCash",
    ]);
    expect(
      await fields(await close("cashier_a", mine.id, { ...closing, note: "x".repeat(301) })),
    ).toEqual(["note"]);
    expect(((await (await one("cashier_a", mine.id)).json()) as Register).status).toBe("open");
  });

  it("closes once, storing expected, counted and the difference", async () => {
    const mine = ((await (await current("cashier_a")).json()) as { register: Register }).register;
    // Others cannot close it: a cashier of the same location, another business, a viewer.
    expect(await code(await close("cashier2_a1", mine.id, closing), 404)).toBe("NOT_FOUND");
    expect(await code(await close("owner_b", mine.id, closing), 404)).toBe("NOT_FOUND");
    expect(await code(await close("viewer_a", mine.id, closing), 403)).toBe("FORBIDDEN");
    // Twenty taka are missing: the closing must say why (fixture 5).
    const short = { countedCash: "480.50", cardSlips: "3", cheques: "0" };
    expect(await fields(await close("cashier_a", mine.id, short))).toEqual(["note"]);
    expect(await fields(await close("cashier_a", mine.id, { ...short, note: "   " }))).toEqual([
      "note",
    ]);
    expect(
      await fields(await close("cashier_a", mine.id, { ...short, countedCash: "500.49" })),
    ).toEqual(["note"]);
    expect(((await (await one("cashier_a", mine.id)).json()) as Register).status).toBe("open");
    const res = await close("cashier_a", mine.id, { ...short, note: " Twenty short " });
    expect(res.status, await res.clone().text()).toBe(200);
    const closed = (await res.json()) as Register;
    expect(closed).toMatchObject({
      id: mine.id,
      status: "closed",
      openingCash: 50050,
      expectedCash: 50050,
      countedCash: 48050,
      difference: -2000,
      cardSlips: 3,
      cheques: 0,
      closingNote: "Twenty short",
      closedByName: "cashier_a",
      mine: true,
    });
    expect(new Date(closed.closedAt!).getTime()).toBeGreaterThanOrEqual(
      new Date(closed.openedAt).getTime(),
    );
    // Closing again changes nothing.
    expect(await code(await close("cashier_a", mine.id, closing), 409)).toBe("REGISTER_CLOSED");
    expect(await code(await close("owner_a", mine.id, closing), 409)).toBe("REGISTER_CLOSED");
    expect((await (await one("cashier_a", mine.id)).json()) as Register).toEqual(closed);
    expect(((await (await current("cashier_a")).json()) as { register: null }).register).toBeNull();
    const audit = await sql<{ action: string; data: Record<string, unknown> }[]>`
      select action, data from audit_event where entity_type = 'cash_register' and entity_id = ${mine.id} order by id`;
    expect(audit.map((a) => a.action)).toEqual(["register.opened", "register.closed"]);
    expect(audit[1]!.data).toMatchObject({
      expectedCash: 50050,
      countedCash: 48050,
      difference: -2000,
      cardSlips: 3,
    });
    // The next shift is a new register; more cash than expected is a positive difference.
    const next = await opened("cashier_a", "A2", "100");
    expect(next.id).not.toBe(mine.id);
    const over = (await (
      await close("cashier_a", next.id, { countedCash: "100.01", cardSlips: "0", cheques: "2" })
    ).json()) as Register;
    expect(over).toMatchObject({ difference: 1, cheques: 2, closingNote: null });
    const exact = await opened("cashier_a", "A1", "75");
    expect(
      (
        (await (
          await close("cashier_a", exact.id, { countedCash: "75.00", cardSlips: "0", cheques: "0" })
        ).json()) as Register
      ).difference,
    ).toBe(0);
    expect((await list("cashier_a", "status=closed")).total).toBe(3);
    expect(
      (await list("cashier_a", "sort=difference&dir=asc")).items.map((r) => r.difference),
    ).toEqual([-2000, 0, 1]);
  });

  it("a manager closes another user's register at their own location only", async () => {
    const racer = ((await (await current("racer_a")).json()) as { register: Register }).register;
    const ownerReg = ((await (await current("owner_a")).json()) as { register: Register }).register;
    const theirs = await opened("cashier2_a1", "A1", "20");
    // Not at the second location.
    expect(await code(await close("manager_a1", ownerReg.id, closing), 404)).toBe("NOT_FOUND");
    const res = await close("manager_a1", theirs.id, { ...closing, countedCash: "20" });
    expect(res.status, await res.clone().text()).toBe(200);
    const closed = (await res.json()) as Register;
    expect(closed).toMatchObject({
      status: "closed",
      openedByName: "cashier2_a1",
      closedByName: "manager_a1",
      mine: false,
      difference: 0,
    });
    // Its user sees who closed it, and can open the next one.
    expect(((await (await one("cashier2_a1", theirs.id)).json()) as Register).closedByName).toBe(
      "manager_a1",
    );
    await opened("cashier2_a1", "A1", "5");
    // registers.manage alone is enough to close, within one's locations.
    const racerAtA1 = racer.branchId === branches.A1;
    const byAuditor = await close("auditor_a1", racer.id, closing);
    expect(byAuditor.status).toBe(racerAtA1 ? 200 : 404);
    expect((await close("owner_a", ownerReg.id, closing)).status).toBe(200);
  });

  it("the database itself keeps registers as they were posted", async () => {
    const [shut] = await sql<{ id: string }[]>`
      select id from cash_register where status = 'closed' limit 1`;
    const [live] = await sql<{ id: string; opened_by: string }[]>`
      select id, opened_by from cash_register where status = 'open' limit 1`;
    await expect(
      sql`update cash_register set counted_cash = 1 where id = ${shut!.id}`,
    ).rejects.toThrow(/immutable/);
    await expect(
      sql`update cash_register set status = 'open', closed_at = null, closed_by = null, expected_cash = null, counted_cash = null, card_slips = null, cheques = null, closing_note = null where id = ${shut!.id}`,
    ).rejects.toThrow(/immutable/);
    await expect(sql`delete from cash_register where id = ${shut!.id}`).rejects.toThrow(
      /never removed/,
    );
    await expect(sql`delete from cash_register where id = ${live!.id}`).rejects.toThrow(
      /never removed/,
    );
    // Since sales point at their register (M05.02) a plain TRUNCATE is refused even earlier;
    // with CASCADE it reaches the triggers, which refuse it.
    await expect(sql`truncate cash_register`).rejects.toThrow();
    await expect(sql`truncate cash_register cascade`).rejects.toThrow(/never removed|append-only/);
    await expect(
      sql`update cash_register set opening_cash = 1 where id = ${live!.id}`,
    ).rejects.toThrow(/can only be closed/);
    const fullClose = (over: Record<string, string>) => {
      const set = {
        status: "'closed'",
        closed_at: "now()",
        closed_by: "opened_by",
        expected_cash: "opening_cash",
        counted_cash: "0",
        card_slips: "0",
        cheques: "0",
        ...over,
      };
      return sql.unsafe(
        `update cash_register set ${Object.entries(set)
          .map(([k, v]) => `${k} = ${v}`)
          .join(", ")} where id = '${live!.id}'`,
      );
    };
    await expect(fullClose({ opening_cash: "opening_cash + 1" })).rejects.toThrow(
      /opening figures/,
    );
    await expect(fullClose({ opened_at: "now()" })).rejects.toThrow(/opening figures/);
    await expect(fullClose({ branch_id: "gen_random_uuid()" })).rejects.toThrow(/opening figures/);
    // Half a closing, and figures out of range.
    await expect(
      sql`update cash_register set status = 'closed', closed_at = now() where id = ${live!.id}`,
    ).rejects.toThrow(/cash_register_closing_complete/);
    await expect(fullClose({ counted_cash: "-1" })).rejects.toThrow(/cash_register_closing_range/);
    await expect(fullClose({ card_slips: "10000" })).rejects.toThrow(/cash_register_closing_range/);
    await expect(fullClose({ closed_at: "opened_at - interval '1 second'" })).rejects.toThrow(
      /cash_register_closing_range/,
    );
    // Less cash than expected and no reason.
    await expect(
      fullClose({ expected_cash: "opening_cash + 100", counted_cash: "opening_cash + 99" }),
    ).rejects.toThrow(/cash_register_shortage_reason/);
    // A second open register for the same user, written around the application.
    await expect(
      sql`insert into cash_register (organization_id, branch_id, opened_by, opening_cash)
          select organization_id, branch_id, opened_by, 0 from cash_register where id = ${live!.id}`,
    ).rejects.toThrow(/cash_register_one_open_uq/);
    await expect(
      sql`insert into cash_register (organization_id, branch_id, opened_by, opening_cash)
          select organization_id, branch_id, ${userIds.viewer_a!}, -1 from cash_register where id = ${live!.id}`,
    ).rejects.toThrow(/cash_register_opening_cash_range/);
    expect((await sql`select status from cash_register where id = ${live!.id}`)[0]!.status).toBe(
      "open",
    );
  });

  it("uses the business day of the opening and the expected cash stored at closing", async () => {
    // Written around the application: 01:00 on 02-01-2026 in Dhaka is still 01-01-2026 in UTC.
    const [night] = await sql<{ id: string }[]>`
      insert into cash_register (organization_id, branch_id, opened_by, opening_cash, opened_at)
      select organization_id, id, ${userIds.viewer_a!}, 100, '2026-01-01T19:00:00Z' from branch where code = 'A1'
      returning id`;
    const on = async (day: string) =>
      (await list("owner_a", `from=${day}&to=${day}`)).items.map((r) => r.id);
    expect(await on("2026-01-02")).toEqual([night!.id]);
    expect(await on("2026-01-01")).toEqual([]);
    // A register that took sales: what was expected at closing is what was stored then.
    const [sold] = await sql<{ id: string }[]>`
      insert into cash_register (organization_id, branch_id, opened_by, opening_cash, opened_at,
        status, closed_by, closed_at, expected_cash, counted_cash, card_slips, cheques, closing_note)
      select organization_id, id, ${userIds.owner_a!}, 10000, '2026-01-03T04:00:00Z',
        'closed', ${userIds.owner_a!}, '2026-01-03T12:00:00Z', 30000, 25000, 1, 0, 'Change given twice' from branch where code = 'A1'
      returning id`;
    const seen = (await (await one("owner_a", sold!.id)).json()) as Register;
    expect(seen).toMatchObject({
      openingCash: 10000,
      expectedCash: 30000,
      countedCash: 25000,
      difference: -5000,
    });
    expect((await list("owner_a", "from=2026-01-03&to=2026-01-03")).items[0]).toEqual(seen);
  });

  it("a user who lost the register permission no longer sees their old shifts", async () => {
    const before = await list("cashier_a");
    expect(before.total).toBe(3);
    // Now an auditor without any location: allowed to manage registers, but nowhere.
    await sql`
      update membership set all_branches = false,
        role_id = (select id from role where name = 'Auditor')
      where user_id = ${userIds.cashier_a!}`;
    expect((await list("cashier_a")).total).toBe(0);
    expect(await code(await one("cashier_a", before.items[0]!.id), 404)).toBe("NOT_FOUND");
    expect(await code(await current("cashier_a"), 403)).toBe("FORBIDDEN");
    expect(await usersSeenBy("cashier_a")).toEqual([]);
  });
});
