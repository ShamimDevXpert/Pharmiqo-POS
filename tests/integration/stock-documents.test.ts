import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as positionRoute } from "@/app/api/v1/products/[id]/position/route";
import { POST as postStockRoute } from "@/app/api/v1/products/[id]/opening-stock/route";
import { GET as productStockRoute } from "@/app/api/v1/products/[id]/stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { POST as postSale } from "@/app/api/v1/sales/route";
import { POST as branchStatus } from "@/app/api/v1/settings/branches/[id]/status/route";
import { GET as branchList } from "@/app/api/v1/settings/branches/route";
import { POST as decideRoute } from "@/app/api/v1/stock-adjustments/[id]/decide/route";
import {
  GET as getAdjustment,
  PATCH as patchAdjustment,
} from "@/app/api/v1/stock-adjustments/[id]/route";
import { GET as exportAdjustments } from "@/app/api/v1/stock-adjustments/export/route";
import {
  GET as listAdjustments,
  POST as addAdjustment,
} from "@/app/api/v1/stock-adjustments/route";
import { POST as cancelRoute } from "@/app/api/v1/stock-transfers/[id]/cancel/route";
import { POST as receiveRoute } from "@/app/api/v1/stock-transfers/[id]/receive/route";
import {
  GET as getTransfer,
  PATCH as patchTransfer,
} from "@/app/api/v1/stock-transfers/[id]/route";
import { POST as sendRoute } from "@/app/api/v1/stock-transfers/[id]/send/route";
import { GET as exportTransfers } from "@/app/api/v1/stock-transfers/export/route";
import { GET as listTransfers, POST as addTransfer } from "@/app/api/v1/stock-transfers/route";
import { POST as reverseStock } from "@/app/api/v1/stock/batches/[id]/reverse/route";
import { GET as lotsRoute } from "@/app/api/v1/stock/lots/route";
import { GET as reportExport } from "@/app/api/v1/stock/report/export/route";
import { GET as reportRoute } from "@/app/api/v1/stock/report/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

// D114-D119: stock transfers, stock adjustments and the shelf position per location.
const { sql, db } = openTestDb();
const PASSWORD = ["Transfer", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const lots: Record<string, string> = {};
const day = (offset: number) =>
  new Date(Date.parse(`${businessDate(new Date())}T00:00:00Z`) + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);
let seq = 0;
const newKey = () => `std-test-key-${String(++seq).padStart(6, "0")}`;
let orgA = "";
let unit = "";
let napa = "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies of many routes
type Json = any;
type Route = (r: Request, p: { params: Promise<never> }) => Promise<Response>;
type Opts = { id?: string; query?: string; body?: unknown; key?: string | null; method?: string };
async function call(route: unknown, who: string | null, opts: Opts = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (who) headers.cookie = cookies[who]!;
  if (opts.body !== undefined && opts.key !== null)
    headers["idempotency-key"] = opts.key ?? newKey();
  const res = await (route as Route)(
    new Request(`${ORIGIN}/api/v1/x${opts.query ?? ""}`, {
      method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    { params: Promise.resolve(opts.id ? { id: opts.id } : {}) as Promise<never> },
  );
  const text = await res.text();
  let body: Json = null;
  try {
    body = JSON.parse(text);
  } catch {
    // a file
  }
  return { status: res.status, body, text };
}
async function ok(route: unknown, who: string, opts: Opts = {}) {
  const r = await call(route, who, opts);
  expect([200, 201], r.text).toContain(r.status);
  return r.body;
}
async function refused(status: number, code: string, route: unknown, who: string | null, o?: Opts) {
  const r = await call(route, who, o);
  expect(r.status, r.text).toBe(status);
  expect(r.body.error.code).toBe(code);
  return r.body.error as { message: string; details?: { path: string; message: string }[] };
}
async function badField(path: string, route: unknown, who: string, opts: Opts) {
  const e = await refused(422, "VALIDATION", route, who, opts);
  expect(e.details?.map((d) => d.path)).toContain(path);
  return e.details!.find((d) => d.path === path)!.message;
}

const at = async (lot: string, code: string): Promise<number> =>
  (
    await sql<{ q: number }[]>`
      select quantity q from stock_balance where batch_id = ${lots[lot]!} and branch_id = ${branches[code]!}`
  )[0]?.q ?? 0;
/** Every balance is the sum of its movements, and none is below zero. */
async function ledgerHolds() {
  const wrong = await sql`
    select 1 from (select batch_id, branch_id, sum(quantity) q from stock_movement group by 1, 2) m
    full join stock_balance b using (batch_id, branch_id)
    where m.q is distinct from b.quantity or b.quantity < 0`;
  expect(wrong).toHaveLength(0);
}
const line = (lot: string, quantity: number | string) => ({
  batchId: lots[lot],
  quantity: String(quantity),
});
const transfer = (lines: object[], over = {}) => ({
  body: { fromBranchId: branches.A1, toBranchId: branches.A2, note: "", lines, ...over },
});
const adjustment = (lines: object[], over = {}) => ({
  body: {
    branchId: branches.A1,
    direction: "decrease",
    reason: "damaged",
    note: "",
    lines,
    ...over,
  },
});
const add = (who: string, lines: object[], over = {}) =>
  ok(addTransfer, who, transfer(lines, over)) as Promise<{
    id: string;
    refNo: string;
    status: string;
    version: number;
  }>;
/** The receive body with everything arrived, except what `less` takes off by line number. */
async function arrived(id: string, less: Record<number, number> = {}, note = "") {
  const s = await ok(getTransfer, "owner_a", { id });
  return {
    version: s.version,
    note,
    received: Object.fromEntries(
      s.lines.map((l: { id: string; quantity: number }, i: number) => [
        l.id,
        String(l.quantity - (less[i] ?? 0)),
      ]),
    ),
  };
}

async function addStock(
  productId: string,
  code: string,
  lot: string,
  quantity: number,
  exp: string | null,
) {
  await ok(postStockRoute, "owner_a", {
    id: productId,
    body: {
      branchId: branches[code],
      lines: [{ quantity: String(quantity), unitCost: "4.00", lotNumber: lot, expiryDate: exp }],
    },
  });
  const [b] = await sql<{ id: string }[]>`select id from batch where lot_number = ${lot}`;
  lots[lot] = b!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, {
      name: "A",
      branches: [
        { code: "A1", name: "Main" },
        { code: "A2", name: "Second" },
        { code: "A3", name: "Third" },
        { code: "A4", name: "Fourth" },
      ],
    })
  ).id;
  const orgB = (
    await ensureOrganization(db, {
      name: "B",
      branches: [
        { code: "B1", name: "B1" },
        { code: "B2", name: "B2" },
      ],
    })
  ).id;
  for (const b of await db.select().from(branch)) branches[b.code] = b.id;
  const [clerk] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Store Clerk" })
    .returning();
  await db.insert(rolePermission).values(
    ["stock.view", "transfers.create", "adjustments.create"].map((permission) => ({
      roleId: clerk!.id,
      permission,
    })),
  );
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["manager_a2", orgA, "Manager", "A2"],
    ["clerk_a1", orgA, "Store Clerk", "A1"],
    ["clerk_a1b", orgA, "Store Clerk", "A1"],
    ["clerk_all", orgA, "Store Clerk", null],
    ["cashier_a", orgA, "Cashier", null],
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
    cookies[username] = cookieFrom(
      await authPost("/sign-in/username", { username, password: PASSWORD }, { ip: freshIp() }),
    );
  }
  unit = (
    await ok(postUnit, "owner_a", {
      body: { name: "Tablet", shortName: "Tab", allowDecimal: false },
    })
  ).id;
  napa = (
    await ok(postProduct, "owner_a", {
      body: {
        name: "Napa",
        barcodeType: "c128",
        unitId: unit,
        purchasePrice: "4.00",
        sellingPrice: "10.00",
        rackLocation: "Counter",
        packs: [],
        barcodes: [],
      },
    })
  ).id;
  await addStock(napa, "A1", "L1", 500, day(60));
  await addStock(napa, "A1", "L2", 100, null);
  await addStock(napa, "A1", "OLD", 30, day(0));
  await addStock(napa, "A1", "RACE", 10, day(90));
});
afterAll(async () => {
  await sql.end();
});

describe("stock transfers (D114, D115)", () => {
  it("pending moves nothing, sending takes it out, receiving puts the same lots in", async () => {
    const s = await add("manager_a", [line("L1", 40), line("L2", 5)]);
    expect(s).toMatchObject({ status: "pending", version: 1 });
    expect(s.refNo).toMatch(/^ST\d{4}\/\d{4}$/);
    expect(await at("L1", "A1")).toBe(500);

    const sent = await ok(sendRoute, "manager_a", { id: s.id, body: { version: 1 } });
    expect(sent).toMatchObject({ status: "in_transit", version: 2 });
    expect([await at("L1", "A1"), await at("L2", "A1"), await at("L1", "A2")]).toEqual([
      460, 95, 0,
    ]);
    const stock = await ok(productStockRoute, "owner_a", { id: napa });
    expect(stock.branches.find((b: { name: string }) => b.name === "Second").onTheWay).toBe(45);

    await ok(receiveRoute, "manager_a2", { id: s.id, body: await arrived(s.id) });
    expect([await at("L1", "A2"), await at("L2", "A2")]).toEqual([40, 5]);
    const view = await ok(getTransfer, "manager_a2", { id: s.id });
    expect(view).toMatchObject({
      status: "received",
      closedByName: "manager_a2",
      can: { edit: false, send: false, receive: false, cancel: false },
    });
    const rows = await sql`
      select type::text, quantity, unit_cost::int cost from stock_movement where transfer_id = ${s.id}
      order by type::text, quantity`;
    expect(rows.map((r) => [r.type, r.quantity, r.cost])).toEqual([
      ["transfer_in", 5, 400],
      ["transfer_in", 40, 400],
      ["transfer_out", -40, 400],
      ["transfer_out", -5, 400],
    ]);
    const log =
      await sql`select action from audit_event where entity_id = ${s.id} order by created_at`;
    expect(log.map((l) => l.action)).toEqual([
      "transfer.created",
      "transfer.sent",
      "transfer.received",
    ]);
    await ledgerHolds();
  });

  it("units that did not arrive need a note, stay on the transfer and leave the business", async () => {
    const s = await add("owner_a", [line("L1", 10)], { send: true });
    expect(s.status).toBe("in_transit");
    const before = await at("L1", "A2");
    await badField("note", receiveRoute, "manager_a2", {
      id: s.id,
      body: await arrived(s.id, { 0: 3 }),
    });
    const [l] = (await ok(getTransfer, "owner_a", { id: s.id })).lines;
    const body = (received: object) => ({ id: s.id, body: { version: 1, note: "x", received } });
    await badField(`received.${l.id}`, receiveRoute, "manager_a2", {
      ...body({ [l.id]: "11" }),
      body: { version: s.version, note: "x", received: { [l.id]: "11" } },
    });
    await badField(`received.${l.id}`, receiveRoute, "manager_a2", {
      id: s.id,
      body: { version: s.version, note: "x", received: {} },
    });
    await ok(receiveRoute, "manager_a2", {
      id: s.id,
      body: await arrived(s.id, { 0: 3 }, "3 broken on the way"),
    });
    expect(await at("L1", "A2")).toBe(before + 7);
    const list = await ok(listTransfers, "owner_a", { query: `?q=${s.refNo}` });
    expect(list.items).toMatchObject([{ units: 10, missing: 3, value: 4_000 }]);
    await ledgerHolds();
  });

  it("cancelling: pending moves nothing, on the way everything goes back, received is too late", async () => {
    const start = await at("L1", "A1");
    const a = await add("owner_a", [line("L1", 7)]);
    await badField("note", cancelRoute, "owner_a", { id: a.id, body: { version: 1, note: "" } });
    await ok(cancelRoute, "owner_a", { id: a.id, body: { version: 1, note: "Not needed" } });
    const b = await add("owner_a", [line("L1", 7)], { send: true });
    expect(await at("L1", "A1")).toBe(start - 7);
    await ok(cancelRoute, "owner_a", {
      id: b.id,
      body: { version: b.version, note: "Van broke down" },
    });
    expect(await at("L1", "A1")).toBe(start);
    await refused(409, "TRANSFER_STATE", receiveRoute, "manager_a2", {
      id: b.id,
      body: await arrived(b.id),
    });
    await refused(409, "TRANSFER_STATE", sendRoute, "owner_a", { id: a.id, body: { version: 2 } });
    await ledgerHolds();
  });

  it("checks places, lots, expiry, stock and quantities", async () => {
    const cases: [Opts, string][] = [
      [transfer([line("L1", 1)], { toBranchId: branches.A1 }), "toBranchId"],
      [transfer([line("L1", 1)], { toBranchId: branches.B1 }), "toBranchId"],
      [transfer([line("L1", 1)], { toBranchId: "" }), "toBranchId"],
      [transfer([line("L1", 1)], { fromBranchId: branches.B1 }), "fromBranchId"],
      [transfer([]), "lines"],
      [transfer([line("L1", 0)]), "lines.0.quantity"],
      [transfer([line("L1", "1.5")]), "lines.0.quantity"],
      [transfer([line("L1", -1)]), "lines.0.quantity"],
      [transfer([line("L1", 1), line("L1", 1)]), "lines.1.quantity"],
      [transfer([line("L1", 999_999)]), "lines.0.quantity"],
      [transfer([line("RACE", 1)], { fromBranchId: branches.A3 }), "lines.0.quantity"],
    ];
    for (const [opts, path] of cases) await badField(path, addTransfer, "owner_a", opts);
    // D62: expired from the morning of its expiry date.
    expect(
      await badField("lines.0.quantity", addTransfer, "owner_a", transfer([line("OLD", 1)])),
    ).toContain("expired");
    await refused(422, "VALIDATION", addTransfer, "owner_a", {
      ...transfer([line("L1", 1)]),
      key: null,
    });
  });

  it("only a pending one changes, and only as it was last seen", async () => {
    const s = await add("clerk_a1", [line("L1", 3)]);
    const patch = (version: number, over = {}): Opts => ({
      id: s.id,
      method: "PATCH",
      body: {
        ...transfer([line("L1", 4), line("L2", 1)], { toBranchId: branches.A3 }).body,
        version,
        ...over,
      },
    });
    await badField(
      "fromBranchId",
      patchTransfer,
      "owner_a",
      patch(1, { fromBranchId: branches.A2, toBranchId: branches.A1 }),
    );
    expect(await ok(patchTransfer, "clerk_a1", patch(1))).toMatchObject({ version: 2 });
    await refused(409, "STALE", patchTransfer, "owner_a", patch(1));
    await refused(409, "STALE", sendRoute, "owner_a", { id: s.id, body: { version: 1 } });
    const view = await ok(getTransfer, "clerk_a1", { id: s.id });
    expect(view.toName).toBe("Third");
    expect(view.lines.map((l: { quantity: number }) => l.quantity)).toEqual([4, 1]);
    // No cost without the right to see it.
    expect(view.costVisible).toBe(false);
    expect(view.lines[0].unitCost).toBeNull();
    await ok(sendRoute, "clerk_a1", { id: s.id, body: { version: 2 } });
    await refused(409, "TRANSFER_STATE", patchTransfer, "clerk_a1", patch(3));
    await ok(receiveRoute, "manager_a", { id: s.id, body: await arrived(s.id) });
  });

  it("the same request twice sends once", async () => {
    const key = newKey();
    const start = await at("L1", "A1");
    const opts = { ...transfer([line("L1", 2)], { send: true }), key };
    const [a, b] = [
      await call(addTransfer, "owner_a", opts),
      await call(addTransfer, "owner_a", opts),
    ];
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.id).toBe(a.body.id);
    expect(await at("L1", "A1")).toBe(start - 2);
    const got = { id: a.body.id, body: await arrived(a.body.id), key: newKey() };
    const had = await at("L1", "A2");
    await ok(receiveRoute, "manager_a2", got);
    await ok(receiveRoute, "manager_a2", got);
    expect(await at("L1", "A2")).toBe(had + 2);
  });

  it("two people at once: stock never goes below zero and one transfer is received once", async () => {
    const sends = await Promise.all(
      ["owner_a", "manager_a"].map((who) =>
        call(addTransfer, who, transfer([line("RACE", 8)], { send: true })),
      ),
    );
    expect(sends.map((r) => r.status).sort()[0]).toBe(201);
    expect(sends.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await at("RACE", "A1")).toBe(2);
    const id = sends.find((r) => r.status === 201)!.body.id;
    const body = await arrived(id);
    const both = await Promise.all([
      call(receiveRoute, "manager_a2", { id, body }),
      call(cancelRoute, "owner_a", { id, body: { version: body.version, note: "Changed mind" } }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await at("RACE", "A1")) + (await at("RACE", "A2"))).toBe(10);
    await ledgerHolds();
  });

  it("a saved transfer whose stock was sold meanwhile cannot be sent", async () => {
    await addStock(napa, "A1", "GONE", 5, day(100));
    const s = await add("owner_a", [line("GONE", 5)]);
    await ok(addAdjustment, "owner_a", adjustment([line("GONE", 1)]));
    const e = await refused(409, "LINES_NOT_POSSIBLE", sendRoute, "owner_a", {
      id: s.id,
      body: { version: 1 },
    });
    expect(e.message).toBe("Napa, lot GONE: Only 4 are in stock.");
    await ok(cancelRoute, "owner_a", { id: s.id, body: { version: 1, note: "Sold already" } });
  });

  it("roles, locations and businesses are kept apart", async () => {
    const s = await add("clerk_a1", [line("L1", 1)], { send: true });
    const body = await arrived(s.id);
    // The sender may not receive, neither by permission nor by location.
    await refused(403, "FORBIDDEN", receiveRoute, "clerk_a1", { id: s.id, body });
    for (const opts of [{ query: "" }]) {
      await refused(403, "FORBIDDEN", listTransfers, "cashier_a", opts);
      await refused(403, "FORBIDDEN", exportTransfers, "cashier_a", opts);
    }
    await refused(403, "FORBIDDEN", addTransfer, "cashier_a", transfer([line("L1", 1)]));
    await refused(403, "FORBIDDEN", lotsRoute, "cashier_a", {
      query: `?branchId=${branches.A1}&use=transfer&q=napa`,
    });
    await refused(401, "UNAUTHENTICATED", listTransfers, null);
    // The receiving manager sees it, but cannot cancel what another location sent.
    await refused(403, "FORBIDDEN", cancelRoute, "manager_a2", {
      id: s.id,
      body: { version: s.version, note: "Not mine" },
    });
    expect((await ok(getTransfer, "manager_a2", { id: s.id })).can).toEqual({
      edit: false,
      send: false,
      receive: true,
      cancel: false,
    });
    await badField("fromBranchId", addTransfer, "manager_a2", transfer([line("L1", 1)]));
    const third = await add("owner_a", [line("L1", 1)], { toBranchId: branches.A3 });
    await refused(404, "NOT_FOUND", getTransfer, "manager_a2", { id: third.id });
    for (const [route, opts] of [
      [getTransfer, {}],
      [sendRoute, { body: { version: 1 } }],
      [receiveRoute, { body }],
      [cancelRoute, { body: { version: 1, note: "Foreign" } }],
    ] as const) {
      await refused(404, "NOT_FOUND", route, "owner_b", { id: s.id, ...opts });
    }
    expect((await ok(listTransfers, "owner_b")).total).toBe(0);
    await ok(receiveRoute, "manager_a2", { id: s.id, body });
    await ok(cancelRoute, "owner_a", { id: third.id, body: { version: 1, note: "Test done" } });
  });

  it("list: filters, search, totals and export", async () => {
    const all = await ok(listTransfers, "owner_a", { query: "?pageSize=100" });
    const received = await ok(listTransfers, "owner_a", { query: "?status=received&pageSize=100" });
    expect(received.items.every((r: { status: string }) => r.status === "received")).toBe(true);
    expect(received.total).toBeLessThan(all.total);
    const third = await ok(listTransfers, "owner_a", { query: `?branch=${branches.A3}` });
    expect(third.items.every((r: { toName: string }) => r.toName === "Third")).toBe(true);
    expect((await ok(listTransfers, "owner_a", { query: "?q=RACE" })).total).toBe(1);
    expect((await ok(listTransfers, "owner_a", { query: `?from=${day(1)}` })).total).toBe(0);
    const csv = (await call(exportTransfers, "owner_a", { query: "?format=csv" })).text;
    expect(csv.trim().split(/\r?\n/)).toHaveLength(all.total + 1);
    expect(csv).toContain("Value at Cost");
    const plain = (await call(exportTransfers, "clerk_a1", { query: "?format=csv" })).text;
    expect(plain).not.toContain("Value at Cost");
  });
});

describe("stock adjustments (D117)", () => {
  it("someone who may approve changes the stock at once", async () => {
    const start = await at("L1", "A1");
    const a = await ok(addAdjustment, "manager_a", adjustment([line("L1", 4)]));
    expect(a.status).toBe("applied");
    expect(a.refNo).toMatch(/^SA\d{4}\/\d{4}$/);
    await ok(
      addAdjustment,
      "manager_a",
      adjustment([line("L1", 6)], { direction: "increase", reason: "found" }),
    );
    expect(await at("L1", "A1")).toBe(start + 2);
    const log =
      await sql`select action from audit_event where entity_id = ${a.id} order by created_at`;
    expect(log.map((l) => l.action)).toEqual(["adjustment.created", "adjustment.applied"]);
    await ledgerHolds();
  });

  it("expired stock is written off whole, and nothing else under that reason", async () => {
    const found = await ok(lotsRoute, "owner_a", {
      query: `?branchId=${branches.A1}&use=decrease&expired=1`,
    });
    expect(found.items).toMatchObject([{ lotNumber: "OLD", quantity: 30, expiry: "expired" }]);
    await badField(
      "lines.0.quantity",
      addAdjustment,
      "owner_a",
      adjustment([line("L1", 1)], { reason: "expired" }),
    );
    await ok(addAdjustment, "owner_a", adjustment([line("OLD", 30)], { reason: "expired" }));
    expect(await at("OLD", "A1")).toBe(0);
    // An increase may still name a lot that has run out.
    const again = await ok(lotsRoute, "owner_a", {
      query: `?branchId=${branches.A1}&use=increase&q=OLD`,
    });
    expect(again.items).toHaveLength(1);
  });

  it("waits for approval when the role requires it; approving moves the stock once", async () => {
    const start = await at("L2", "A1");
    const a = await ok(addAdjustment, "clerk_a1", adjustment([line("L2", 3)]));
    expect(a.status).toBe("pending");
    expect(await at("L2", "A1")).toBe(start);
    const decide = (decision: string, version = 1, note = ""): Opts => ({
      id: a.id,
      body: { decision, version, note },
    });
    await refused(403, "FORBIDDEN", decideRoute, "clerk_a1", decide("approve"));
    await refused(403, "FORBIDDEN", decideRoute, "clerk_a1b", decide("withdraw"));
    await refused(404, "NOT_FOUND", decideRoute, "manager_a2", decide("approve"));
    await refused(404, "NOT_FOUND", decideRoute, "owner_b", decide("approve"));
    const edit = (version: number, who = "clerk_a1") =>
      [
        patchAdjustment,
        who,
        {
          id: a.id,
          method: "PATCH",
          body: { ...adjustment([line("L2", 5)], { reason: "count" }).body, version },
        },
      ] as const;
    await refused(403, "FORBIDDEN", ...edit(1, "clerk_a1b"));
    await ok(...edit(1));
    // Nobody approves what they have not seen.
    await refused(409, "STALE", decideRoute, "manager_a", decide("approve", 1));
    const both = await Promise.all(
      ["manager_a", "owner_a"].map((who) => call(decideRoute, who, decide("approve", 2))),
    );
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await at("L2", "A1")).toBe(start - 5);
    await refused(409, "ADJUSTMENT_DECIDED", ...edit(3));
    expect(await ok(getAdjustment, "clerk_a1", { id: a.id })).toMatchObject({
      status: "applied",
      createdByName: "clerk_a1",
      costVisible: false,
      can: { edit: false, decide: false, withdraw: false },
    });
    await ledgerHolds();
  });

  it("rejecting needs a reason; rejected and withdrawn ones never move stock", async () => {
    const start = await at("L2", "A1");
    const a = await ok(addAdjustment, "clerk_a1", adjustment([line("L2", 3)]));
    await badField("note", decideRoute, "manager_a", {
      id: a.id,
      body: { decision: "reject", version: 1, note: "" },
    });
    await ok(decideRoute, "manager_a", {
      id: a.id,
      body: { decision: "reject", version: 1, note: "Count again" },
    });
    const b = await ok(addAdjustment, "clerk_a1", adjustment([line("L2", 3)]));
    await ok(decideRoute, "clerk_a1", { id: b.id, body: { decision: "withdraw", version: 1 } });
    expect(await at("L2", "A1")).toBe(start);
    expect((await ok(getAdjustment, "clerk_a1", { id: a.id })).decisionNote).toBe("Count again");
  });

  it("checks reason, note, stock, location and lots", async () => {
    const up = { direction: "increase" };
    const cases: [Opts, string][] = [
      [adjustment([line("L1", 1)], { reason: "" }), "reason"],
      [adjustment([line("L1", 1)], { reason: "found" }), "reason"],
      [adjustment([line("L1", 1)], { ...up, reason: "damaged" }), "reason"],
      [adjustment([line("L1", 1)], { reason: "other" }), "note"],
      [adjustment([line("L1", 999_999)]), "lines.0.quantity"],
      [adjustment([]), "lines"],
      [adjustment([line("L1", 1)], { branchId: branches.B1 }), "branchId"],
      // An increase is no way to invent stock of a lot the location never had.
      [
        adjustment([line("OLD", 1)], { ...up, reason: "found", branchId: branches.A3 }),
        "lines.0.quantity",
      ],
    ];
    for (const [opts, path] of cases) await badField(path, addAdjustment, "owner_a", opts);
    await refused(403, "FORBIDDEN", addAdjustment, "cashier_a", adjustment([line("L1", 1)]));
    await refused(403, "FORBIDDEN", listAdjustments, "cashier_a");
    await refused(403, "FORBIDDEN", exportAdjustments, "cashier_a");
  });

  it("list: waiting count, values and export", async () => {
    const list = await ok(listAdjustments, "owner_a", { query: "?pageSize=100" });
    const sum = (d: string) =>
      list.items
        .filter((r: Json) => r.status === "applied" && r.direction === d)
        .reduce((n: number, r: Json) => n + r.value, 0);
    expect(list).toMatchObject({ waiting: 0, added: sum("increase"), removed: sum("decrease") });
    expect(list.removed).toBeGreaterThan(0);
    const expired = await ok(listAdjustments, "owner_a", { query: "?reason=expired" });
    expect(expired.items).toMatchObject([{ units: 30, value: 12_000 }]);
    expect((await ok(listAdjustments, "manager_a2")).total).toBe(0);
    const csv = (await call(exportAdjustments, "owner_a", { query: "?format=csv" })).text;
    expect(csv.trim().split(/\r?\n/)).toHaveLength(list.total + 1);
    expect((await ok(listAdjustments, "clerk_a1")).removed).toBeNull();
  });
});

describe("what the rest of the shop sees", () => {
  it("received lots are sold at their new location; stock on the way is not", async () => {
    await addStock(napa, "A1", "MOVE", 6, day(20));
    const s = await add("owner_a", [line("MOVE", 6)], { toBranchId: branches.A3, send: true });
    await ok(postOpen, "owner_a", { body: { branchId: branches.A3, openingCash: "0" } });
    const have = (
      await sql<{ q: number }[]>`select coalesce(sum(sb.quantity), 0)::int q from stock_balance sb
        join batch b on b.id = sb.batch_id
        where sb.branch_id = ${branches.A3!} and (b.expiry_date is null or b.expiry_date > ${day(0)}::date)`
    )[0]!.q;
    const sell = (quantity: number) =>
      call(postSale, "owner_a", {
        body: {
          lines: [
            {
              productId: napa,
              quantity: String(quantity),
              discount: { type: "none", value: "" },
            },
          ],
          discount: { type: "none", value: "" },
          payments: [{ method: "cash", amount: String(quantity * 10) }],
        },
      });
    expect((await sell(have + 1)).status).not.toBe(201);
    await ok(receiveRoute, "owner_a", { id: s.id, body: await arrived(s.id) });
    const sale = await sell(have + 1);
    expect(sale.status, sale.text).toBe(201);
    expect(await at("MOVE", "A3")).toBeLessThan(6);
    await ledgerHolds();
  });

  it("one lot can stand at two locations, and is no longer untouched opening stock", async () => {
    await addStock(napa, "A1", "SPLIT", 6, day(30));
    const s = await add("owner_a", [line("SPLIT", 2)], { send: true });
    await ok(receiveRoute, "owner_a", { id: s.id, body: await arrived(s.id) });
    const stock = await ok(productStockRoute, "owner_a", { id: napa });
    expect(
      stock.batches
        .filter((b: Json) => b.id === lots.SPLIT)
        .map((b: Json) => [b.branchName, b.quantity, b.reversible]),
    ).toEqual(
      expect.arrayContaining([
        ["Main", 4, false],
        ["Second", 2, false],
      ]),
    );
    await refused(409, "STOCK_ALREADY_USED", reverseStock, "owner_a", {
      id: lots.SPLIT!,
      body: {},
    });
    await ledgerHolds();
  });

  it("a location with unfinished documents cannot be turned off", async () => {
    const turnOff = async () => {
      const list = await ok(branchList, "owner_a", { query: "?pageSize=100" });
      const place = list.items.find((b: { id: string }) => b.id === branches.A4);
      return call(branchStatus, "owner_a", {
        id: branches.A4,
        body: { active: false, expectedUpdatedAt: place.updatedAt },
      });
    };
    const s = await add("owner_a", [line("L1", 1)], { toBranchId: branches.A4, send: true });
    expect((await turnOff()).body.error.code).toBe("TRANSFER_OPEN");
    await ok(receiveRoute, "owner_a", { id: s.id, body: await arrived(s.id) });
    const here = { branchId: branches.A4 };
    await ok(addAdjustment, "owner_a", adjustment([line("L1", 1)], here));
    const up = { ...here, direction: "increase", reason: "found" };
    const a = await ok(addAdjustment, "clerk_all", adjustment([line("L1", 1)], up));
    expect((await turnOff()).body.error.code).toBe("ADJUSTMENT_OPEN");
    await ok(decideRoute, "clerk_all", { id: a.id, body: { decision: "withdraw", version: 1 } });
    const done = await turnOff();
    expect(done.status, done.text).toBe(200);
    await badField(
      "toBranchId",
      addTransfer,
      "owner_a",
      transfer([line("L1", 1)], { toBranchId: branches.A4 }),
    );
  });

  it("rack, row and position per location, with the product's shelf as fallback (D119)", async () => {
    const set = (code: string, over = {}): Opts => ({
      id: napa,
      body: { branchId: branches[code], rack: "R1", rowName: "2", position: "", ...over },
    });
    await ok(positionRoute, "owner_a", set("A1"));
    const report = async () =>
      Object.fromEntries(
        (await ok(reportRoute, "owner_a", { query: "?q=napa&pageSize=100" })).items.map(
          (r: Json) => [r.branchName, r.position],
        ),
      );
    expect(await report()).toMatchObject({ Main: "R1 / 2", Second: "Counter" });
    const [lot] = (
      await ok(lotsRoute, "clerk_a1", { query: `?branchId=${branches.A1}&use=decrease&q=L1` })
    ).items;
    expect(lot.position).toBe("R1 / 2");
    expect((await call(reportExport, "owner_a", { query: "?format=csv" })).text).toContain(
      "Rack / Row / Position",
    );
    await ok(positionRoute, "owner_a", set("A1", { rack: "", rowName: "" }));
    expect((await report()).Main).toBe("Counter");
    await refused(403, "FORBIDDEN", positionRoute, "clerk_a1", set("A1"));
    await badField("branchId", positionRoute, "owner_a", set("B1"));
    await badField("rack", positionRoute, "owner_a", set("A1", { rack: "x".repeat(31) }));
    await refused(404, "NOT_FOUND", positionRoute, "owner_b", {
      id: napa,
      body: { ...(set("A1").body as object), branchId: branches.B1 },
    });
  });
});

describe("the database holds the rules on its own", () => {
  const fails = (run: Promise<unknown>, text: RegExp) => expect(run).rejects.toThrow(text);

  it("documents cannot be rewritten, skipped ahead or deleted", async () => {
    const s = await add("owner_a", [line("L1", 1)], { send: true });
    await fails(sql`delete from stock_transfer where id = ${s.id}`, /cancelled, not deleted/);
    await fails(
      sql`update stock_transfer set status = 'pending', sent_on = null, sent_by = null, version = 9 where id = ${s.id}`,
      /cannot go from/,
    );
    await fails(
      sql`update stock_transfer_line set quantity = 50 where transfer_id = ${s.id}`,
      /are fixed/,
    );
    // Received on paper, without the stock.
    await fails(
      sql.begin(async (tx) => {
        await tx`update stock_transfer_line set received_quantity = quantity where transfer_id = ${s.id}`;
        await tx`update stock_transfer set status = 'received', closed_on = sent_on, closed_by = sent_by,
          version = version + 1 where id = ${s.id}`;
      }),
      /does not match its lines/,
    );
    await ok(receiveRoute, "manager_a2", { id: s.id, body: await arrived(s.id) });
    const [a] = await sql<
      { id: string }[]
    >`select id from stock_adjustment where status = 'applied' limit 1`;
    await fails(sql`delete from stock_adjustment where id = ${a!.id}`, /never deleted/);
    await fails(
      sql`update stock_adjustment set note = 'x', version = version + 1 where id = ${a!.id}`,
      /is fixed/,
    );
    await fails(
      sql`update stock_adjustment_line set quantity = 1 where adjustment_id = ${a!.id}`,
      /are fixed/,
    );
  });

  it("the migration gave Manager the six rights and Cashier none", async () => {
    const rows = await sql`
      select r.name, count(*)::int n from role r join role_permission p on p.role_id = r.id
      where r.organization_id = ${orgA} and (p.permission like 'transfers.%' or p.permission like 'adjustments.%')
        and r.name in ('Manager', 'Cashier') group by 1`;
    expect(rows).toMatchObject([{ name: "Manager", n: 6 }]);
  });
});
