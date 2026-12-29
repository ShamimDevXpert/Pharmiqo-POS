import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { DELETE as deleteProduct, PATCH as patchProduct } from "@/app/api/v1/products/[id]/route";
import { PUT as putStatus } from "@/app/api/v1/products/[id]/status/route";
import { GET as getStock } from "@/app/api/v1/products/[id]/stock/route";
import { GET as listProducts, POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postReverse } from "@/app/api/v1/stock/batches/[id]/reverse/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import type { StaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import {
  auditEvent,
  batch,
  branch,
  idempotencyKey,
  role,
  rolePermission,
  stockBalance,
  stockMovement,
} from "@/server/db/schema";
import { DomainError } from "@/server/domain/errors";
import { ensureOrganization } from "@/server/domain/organization";
import { addOpeningStock, postStock, reverseOpeningStock } from "@/server/domain/stock";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Stock-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const users: Record<string, string> = {};
let orgA = "";
let unitA = "";
let unitA2 = "";
let unitB = "";
let keySeq = 0;
const newKey = () => `test-key-${String(++keySeq).padStart(8, "0")}`;

type ErrBody = { error: { code: string; details?: { path: string; message: string }[] } };
type Opening = { productId: string; branchId: string; batches: { id: string; quantity: number }[] };
type Stock = {
  total: number;
  costVisible: boolean;
  branches: { id: string; name: string; quantity: number }[];
  batches: {
    id: string;
    branchId: string;
    lotNumber: string | null;
    expiryDate: string | null;
    expiry: string;
    quantity: number;
    unitCost: number | null;
    reversible: boolean;
    receivedOn: string;
  }[];
};
type P = { id: string; updatedAt: string; unitId: string; stock: number | null };

function req(
  method: string,
  path: string,
  opts: { who?: string; body?: unknown; key?: string; branch?: string } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) {
    headers.cookie = cookies[opts.who]! + (opts.branch ? `; pharmiqo.branch=${opts.branch}` : "");
  }
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const errOf = async (res: Response) => (await res.json()) as ErrBody;
const line = (over: Record<string, unknown> = {}) => ({
  quantity: "100",
  unitCost: "0.80",
  lotNumber: "L-1",
  expiryDate: "2030-06-30",
  ...over,
});
const open = (
  who: string | undefined,
  productId: string,
  body: unknown,
  key: string | undefined = newKey(),
) =>
  postOpening(
    req("POST", `/api/v1/products/${productId}/opening-stock`, { who, body, key }),
    idParams(productId),
  );
const opened = async (who: string, productId: string, body: unknown) => {
  const res = await open(who, productId, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Opening;
};
const stockOf = async (who: string, productId: string) => {
  const res = await getStock(
    req("GET", `/api/v1/products/${productId}/stock`, { who }),
    idParams(productId),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as Stock;
};
const reverse = (who: string, batchId: string) =>
  postReverse(req("POST", `/api/v1/stock/batches/${batchId}/reverse`, { who }), idParams(batchId));
const makeProduct = async (who: string, name: string, unitId: string) => {
  const res = await postProduct(
    req("POST", "/api/v1/products", {
      who,
      body: {
        name,
        barcodeType: "c128",
        unitId,
        purchasePrice: "0.80",
        sellingPrice: "1.20",
        alertQuantity: "50",
        packs: [],
        barcodes: [],
      },
    }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as P;
};
/** The ledger and the balances must always agree, for every branch and batch. */
async function expectLedgerMatchesBalances() {
  const rows = await sql<{ diff: number }[]>`
    select count(*)::int as diff from (
      select branch_id, batch_id, sum(quantity)::int as q from stock_movement group by 1, 2
    ) m full join stock_balance b using (branch_id, batch_id)
    where m.q is distinct from b.quantity`;
  expect(rows[0]!.diff).toBe(0);
}

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
    await ensureOrganization(db, {
      name: "A",
      branches: [
        { code: "A1", name: "Main" },
        { code: "A2", name: "Second" },
        { code: "A3", name: "Closed" },
      ],
    })
  ).id;
  const orgB = (await ensureOrganization(db, { name: "B", branches: [{ code: "B1", name: "B1" }] }))
    .id;
  for (const b of await db.select().from(branch)) branches[b.code] = b.id;
  await db.update(branch).set({ isActive: false }).where(eq(branch.code, "A3"));
  const [viewer] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Stock Viewer" })
    .returning();
  await db.insert(rolePermission).values(
    ["dashboard.view", "products.view", "stock.view"].map((permission) => ({
      roleId: viewer!.id,
      permission,
    })),
  );
  // May add opening stock but not see cost.
  const [clerk] = await db
    .insert(role)
    .values({ organizationId: orgA, name: "Stock Clerk" })
    .returning();
  await db.insert(rolePermission).values(
    ["dashboard.view", "products.view", "stock.view", "stock.opening"].map((permission) => ({
      roleId: clerk!.id,
      permission,
    })),
  );
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["clerk_a1", orgA, "Stock Clerk", "A1"],
    ["viewer_a", orgA, "Stock Viewer", null],
    ["cashier_a", orgA, "Cashier", null],
    ["owner_b", orgB, "Owner", null],
  ] as const) {
    const staff = await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: PASSWORD,
      roleName,
      allBranches: only === null,
      branchIds: only ? [branches[only]!] : [],
    });
    users[username] = staff.id;
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  const unitOf = async (who: string, name: string) => {
    const res = await postUnit(
      req("POST", "/api/v1/units", {
        who,
        body: { name, shortName: name.slice(0, 3), allowDecimal: false },
      }),
      noParams,
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  unitA = await unitOf("owner_a", "Tablet");
  unitA2 = await unitOf("owner_a", "Capsule");
  unitB = await unitOf("owner_b", "Tablet");
});

afterAll(async () => {
  await sql.end();
});

describe("opening stock and the stock ledger (M04.01)", () => {
  let napa: P;

  it("default roles: Manager has the stock permissions, Cashier has none", async () => {
    const rows = await db
      .select({ role: role.name, permission: rolePermission.permission })
      .from(rolePermission)
      .innerJoin(role, eq(role.id, rolePermission.roleId))
      .where(eq(role.organizationId, orgA));
    const of = (name: string) =>
      rows
        .filter((r) => r.role === name && r.permission.startsWith("stock."))
        .map((r) => r.permission)
        .sort();
    expect(of("Manager")).toEqual(["stock.opening", "stock.release", "stock.view"]);
    expect(of("Cashier")).toEqual([]);
  });

  it("permissions and required header", async () => {
    napa = await makeProduct("owner_a", "Napa", unitA);
    const body = { branchId: branches.A1, lines: [line()] };
    expect((await open(undefined, napa.id, body)).status).toBe(401);
    expect((await open("cashier_a", napa.id, body)).status).toBe(403);
    expect((await open("viewer_a", napa.id, body)).status).toBe(403);
    const noKey = await postOpening(
      req("POST", `/api/v1/products/${napa.id}/opening-stock`, { who: "owner_a", body }),
      idParams(napa.id),
    );
    expect(noKey.status).toBe(422);
    expect((await open("owner_a", napa.id, body, "short")).status).toBe(422);
    expect(
      (
        await getStock(
          req("GET", `/api/v1/products/${napa.id}/stock`, { who: "cashier_a" }),
          idParams(napa.id),
        )
      ).status,
    ).toBe(403);
    expect((await reverse("viewer_a", napa.id)).status).toBe(403);
    expect(await db.select().from(stockMovement)).toHaveLength(0);
    expect(await db.select().from(idempotencyKey)).toHaveLength(0);
  });

  it("validates lines and the branch; nothing is posted on failure", async () => {
    const bad = await open("owner_a", napa.id, {
      branchId: branches.A1,
      lines: [line(), line({ quantity: "0", unitCost: "x", expiryDate: undefined })],
    });
    expect(bad.status).toBe(422);
    expect((await errOf(bad)).error.details!.map((d) => d.path).sort()).toEqual([
      "lines.1.expiryDate",
      "lines.1.quantity",
      "lines.1.unitCost",
    ]);
    // Inactive branch, another organization's branch, a branch the user does not work in.
    for (const [who, branchId] of [
      ["owner_a", branches.A3],
      ["owner_a", branches.B1],
      ["clerk_a1", branches.A2],
    ] as const) {
      const res = await open(who, napa.id, { branchId, lines: [line()] });
      expect(res.status, `${who} ${branchId}`).toBe(422);
      expect((await errOf(res)).error.details).toEqual([
        { path: "branchId", message: "Choose a business location you work in" },
      ]);
    }
    // Unknown, malformed and foreign products.
    const other = await makeProduct("owner_b", "Napa", unitB);
    const body = { branchId: branches.A1, lines: [line()] };
    expect((await open("owner_a", other.id, body)).status).toBe(404);
    expect((await open("owner_a", "00000000-0000-4000-8000-000000000000", body)).status).toBe(404);
    expect((await open("owner_a", "nope", body)).status).toBe(404);
    expect(await db.select().from(batch)).toHaveLength(0);
    expect(await db.select().from(stockMovement)).toHaveLength(0);
    expect(await db.select().from(stockBalance)).toHaveLength(0);
    expect(await db.select().from(idempotencyKey)).toHaveLength(0);
  });

  it("posts batches, ledger rows, balances and an audit event in one go", async () => {
    const out = await opened("manager_a", napa.id, {
      branchId: branches.A1,
      lines: [
        line({ quantity: "100", unitCost: "0.80", lotNumber: "L-1", expiryDate: "2030-06-30" }),
        line({ quantity: "40", unitCost: "0", lotNumber: "", expiryDate: null }),
      ],
    });
    expect(out).toMatchObject({ productId: napa.id, branchId: branches.A1 });
    expect(out.batches.map((b) => b.quantity)).toEqual([100, 40]);
    const batches = await db.select().from(batch).where(eq(batch.productId, napa.id));
    expect(
      batches.map((b) => [b.lotNumber, b.expiryDate, b.unitCost, b.source, b.createdBy]).sort(),
    ).toEqual(
      [
        ["L-1", "2030-06-30", 80, "opening", users.manager_a],
        [null, null, 0, "opening", users.manager_a],
      ].sort(),
    );
    const moves = await db.select().from(stockMovement).where(eq(stockMovement.productId, napa.id));
    expect(moves).toHaveLength(2);
    for (const m of moves) {
      expect(m).toMatchObject({
        organizationId: orgA,
        branchId: branches.A1,
        type: "opening",
        actorUserId: users.manager_a,
        businessDate: businessDate(new Date()),
      });
    }
    expect(moves.map((m) => [m.quantity, m.unitCost]).sort()).toEqual(
      [
        [100, 80],
        [40, 0],
      ].sort(),
    );
    const [event] = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.action, "stock.opening_added"), eq(auditEvent.entityId, napa.id)));
    expect(event).toMatchObject({ branchId: branches.A1, actorUserId: users.manager_a });
    expect(event!.data).toEqual({ batches: out.batches });
    await expectLedgerMatchesBalances();
  });

  it("a retry with the same key posts nothing; another body with that key is refused", async () => {
    const key = newKey();
    const body = { branchId: branches.A2, lines: [line({ quantity: "7", lotNumber: "RETRY" })] };
    const first = await open("owner_a", napa.id, body, key);
    expect(first.status).toBe(201);
    const again = await open("owner_a", napa.id, body, key);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(await first.json());
    const changed = await open(
      "owner_a",
      napa.id,
      { ...body, lines: [line({ quantity: "8", lotNumber: "RETRY" })] },
      key,
    );
    expect(changed.status).toBe(409);
    expect((await errOf(changed)).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    // The same key for another product is a different request too.
    const elsewhere = await makeProduct("owner_a", "Ace", unitA);
    expect((await open("owner_a", elsewhere.id, body, key)).status).toBe(409);
    // Double click: two identical requests at the same moment.
    const key2 = newKey();
    const twin = { branchId: branches.A2, lines: [line({ quantity: "3", lotNumber: "TWIN" })] };
    const both = await Promise.all([
      open("owner_a", napa.id, twin, key2),
      open("owner_a", napa.id, twin, key2),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    const lots = (await db.select().from(batch).where(eq(batch.productId, napa.id))).map(
      (b) => b.lotNumber,
    );
    expect(lots.filter((l) => l === "RETRY")).toHaveLength(1);
    expect(lots.filter((l) => l === "TWIN")).toHaveLength(1);
    // Keys are per organization: the other organization may use the same text.
    const theirs = (await db.select().from(batch)).length;
    const otherProduct = await makeProduct("owner_b", "Their product", unitB);
    const res = await open(
      "owner_b",
      otherProduct.id,
      { branchId: branches.B1, lines: [line()] },
      key,
    );
    expect(res.status).toBe(201);
    expect(await db.select().from(batch)).toHaveLength(theirs + 1);
    await expectLedgerMatchesBalances();
  });

  it("reads stock per branch and batch, first to expire first, cost only for catalog managers", async () => {
    const today = businessDate(new Date());
    await opened("owner_a", napa.id, {
      branchId: branches.A1,
      lines: [
        line({ quantity: "5", lotNumber: "OLD", expiryDate: "2020-01-31" }),
        line({ quantity: "6", lotNumber: "SOON", expiryDate: today }),
      ],
    });
    const full = await stockOf("owner_a", napa.id);
    expect(full.costVisible).toBe(true);
    expect(full.total).toBe(100 + 40 + 7 + 3 + 5 + 6);
    expect(full.branches).toEqual([
      { id: branches.A1, name: "Main", quantity: 151, onTheWay: 0 },
      { id: branches.A2, name: "Second", quantity: 10, onTheWay: 0 },
    ]);
    expect(full.batches.map((b) => [b.lotNumber, b.expiry, b.quantity, b.unitCost])).toEqual([
      ["OLD", "expired", 5, 80],
      ["SOON", "expired", 6, 80], // expires today: Q4 / D62
      ["L-1", "ok", 100, 80],
      ["RETRY", "ok", 7, 80],
      ["TWIN", "ok", 3, 80],
      [null, "none", 40, 0],
    ]);
    expect(full.batches.every((b) => b.reversible && b.receivedOn === today)).toBe(true);
    // No catalog.manage: quantities yes, cost no. No stock.opening: nothing is reversible.
    const viewer = await stockOf("viewer_a", napa.id);
    expect(viewer.costVisible).toBe(false);
    expect(viewer.total).toBe(full.total);
    expect(viewer.batches.every((b) => b.unitCost === null && !b.reversible)).toBe(true);
    // A user of one branch sees only that branch.
    const clerk = await stockOf("clerk_a1", napa.id);
    expect(clerk.branches).toEqual([{ id: branches.A1, name: "Main", quantity: 151, onTheWay: 0 }]);
    expect(clerk.total).toBe(151);
    expect(clerk.batches.every((b) => b.branchId === branches.A1 && b.unitCost === null)).toBe(
      true,
    );
    // Another organization cannot read it at all.
    expect(
      (
        await getStock(
          req("GET", `/api/v1/products/${napa.id}/stock`, { who: "owner_b" }),
          idParams(napa.id),
        )
      ).status,
    ).toBe(404);
  });

  it("product list shows stock at the selected branch to users with stock.view", async () => {
    const list = async (who: string, branchCode?: string) =>
      (
        (await (
          await listProducts(
            req("GET", "/api/v1/products?q=Napa", {
              who,
              branch: branchCode && branches[branchCode],
            }),
            noParams,
          )
        ).json()) as { items: P[] }
      ).items.map((p) => p.stock);
    expect(await list("owner_a", "A1")).toEqual([151]);
    expect(await list("owner_a", "A2")).toEqual([10]);
    expect(await list("viewer_a", "A2")).toEqual([10]);
    // A branch the user does not work in falls back to their own branch.
    expect(await list("clerk_a1", "A2")).toEqual([151]);
    const noStockRole = await db
      .insert(role)
      .values({ organizationId: orgA, name: "Shelf Only" })
      .returning();
    await db
      .insert(rolePermission)
      .values({ roleId: noStockRole[0]!.id, permission: "products.view" });
    await createStaff({
      organizationId: orgA,
      name: "shelf",
      email: "shelf@example.test",
      username: "shelf_a",
      password: PASSWORD,
      roleName: "Shelf Only",
      allBranches: true,
    });
    cookies.shelf_a = cookieFrom(
      await authPost(
        "/sign-in/username",
        { username: "shelf_a", password: PASSWORD },
        { ip: freshIp() },
      ),
    );
    expect(await list("shelf_a", "A1")).toEqual([null]);
  });

  it("the ledger cannot be changed and a balance cannot go below zero", async () => {
    await expect(sql`update stock_movement set quantity = 1`).rejects.toThrow(/append-only/);
    await expect(sql`delete from stock_movement`).rejects.toThrow(/append-only/);
    await expect(sql`truncate stock_movement`).rejects.toThrow(/append-only/);
    await expect(sql`update stock_balance set quantity = -1`).rejects.toThrow(
      /stock_balance_nonneg/,
    );
    const [twin] = await db.select().from(batch).where(eq(batch.lotNumber, "TWIN"));
    const ctx = {
      organization: { id: orgA, name: "A", nameBn: null },
      user: { id: users.owner_a },
    } as unknown as StaffContext;
    const out = (quantity: number) => ({
      branchId: branches.A2!,
      productId: napa.id,
      batchId: twin!.id,
      type: "opening_reversal" as const,
      quantity,
      unitCost: 80,
    });
    // Taking 4 from a batch of 3 is refused as a whole, together with the valid entry beside it.
    const before = (await db.select().from(stockMovement)).length;
    await expect(
      db.transaction((tx) => postStock(tx, ctx, [out(-1), out(-3)])),
    ).rejects.toMatchObject({
      code: "INSUFFICIENT_STOCK",
      status: 409,
    });
    await expect(db.transaction((tx) => postStock(tx, ctx, [out(-4)]))).rejects.toBeInstanceOf(
      DomainError,
    );
    expect(await db.select().from(stockMovement)).toHaveLength(before);
    // Stock cannot leave a branch that never held the batch (TWIN is only at Second).
    await expect(
      db.transaction((tx) => postStock(tx, ctx, [{ ...out(-1), branchId: branches.A1! }])),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect(await db.select().from(stockMovement)).toHaveLength(before);
    // Stock arriving in a balance that exists is added to it.
    const [l1] = await db.select().from(batch).where(eq(batch.lotNumber, "L-1"));
    const l1Balance = async () =>
      (
        await db
          .select()
          .from(stockBalance)
          .where(and(eq(stockBalance.batchId, l1!.id), eq(stockBalance.branchId, branches.A1!)))
      )[0]!.quantity;
    expect(await l1Balance()).toBe(100);
    const l1Entry = (quantity: number) => ({
      ...out(quantity),
      branchId: branches.A1!,
      batchId: l1!.id,
    });
    await db.transaction((tx) => postStock(tx, ctx, [l1Entry(5)]));
    expect(await l1Balance()).toBe(105);
    await db.transaction((tx) => postStock(tx, ctx, [l1Entry(-5)]));
    expect(await l1Balance()).toBe(100);
    // Ten concurrent withdrawals of 1 from a batch of 3: exactly three succeed.
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => db.transaction((tx) => postStock(tx, ctx, [out(-1)]))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const [left] = await db
      .select()
      .from(stockBalance)
      .where(and(eq(stockBalance.batchId, twin!.id), eq(stockBalance.branchId, branches.A2!)));
    expect(left!.quantity).toBe(0);
    await expectLedgerMatchesBalances();
    // A movement for a batch of another product is refused by the database.
    const ace = (await db.select().from(batch).where(eq(batch.lotNumber, "RETRY")))[0]!;
    await expect(
      sql`insert into stock_movement (organization_id, branch_id, product_id, batch_id, type, quantity, unit_cost, business_date)
          select ${orgA}, ${branches.A1!}, p.id, ${ace.id}, 'opening', 1, 0, current_date from product p where p.name = 'Ace'`,
    ).rejects.toThrow(/stock_movement_batch_fk/);
  });

  it("reverses untouched opening stock once; used stock cannot be reversed", async () => {
    const byLot = async (lot: string) =>
      (await db.select().from(batch).where(eq(batch.lotNumber, lot)))[0]!;
    const retry = await byLot("RETRY");
    // Other organization, a user of another branch, unknown id.
    expect((await reverse("owner_b", retry.id)).status).toBe(404);
    expect((await reverse("clerk_a1", retry.id)).status).toBe(404);
    expect((await reverse("owner_a", "00000000-0000-4000-8000-000000000000")).status).toBe(404);
    const ok = await reverse("manager_a", retry.id);
    expect(ok.status).toBe(204);
    const moves = await db.select().from(stockMovement).where(eq(stockMovement.batchId, retry.id));
    expect(moves.map((m) => [m.type, m.quantity]).sort()).toEqual(
      [
        ["opening", 7],
        ["opening_reversal", -7],
      ].sort(),
    );
    const [event] = await db
      .select()
      .from(auditEvent)
      .where(eq(auditEvent.action, "stock.opening_reversed"));
    expect(event).toMatchObject({
      entityId: napa.id,
      actorUserId: users.manager_a,
      branchId: branches.A2,
    });
    expect(event!.data).toEqual({ batchId: retry.id, quantity: 7 });
    // Once only.
    const twice = await reverse("manager_a", retry.id);
    expect(twice.status).toBe(409);
    expect((await errOf(twice)).error.code).toBe("STOCK_ALREADY_USED");
    // TWIN was drawn down in the previous test: no longer untouched.
    expect((await reverse("owner_a", (await byLot("TWIN")).id)).status).toBe(409);
    const after = await stockOf("owner_a", napa.id);
    expect(after.batches.map((b) => b.lotNumber)).not.toContain("RETRY");
    expect(after.branches[1]).toMatchObject({ quantity: 0 });
    // Two reversals of the same batch at once: one wins.
    const soon = await byLot("SOON");
    const pair = await Promise.all([reverse("owner_a", soon.id), reverse("owner_a", soon.id)]);
    expect(pair.map((r) => r.status).sort()).toEqual([204, 409]);
    // The loser waited for the winner and then saw the batch as used (not a balance error).
    const loser = pair.find((r) => r.status === 409)!;
    expect((await errOf(loser)).error.code).toBe("STOCK_ALREADY_USED");
    // The domain functions check permissions themselves, not only the routes.
    const viewerCtx = {
      organization: { id: orgA, name: "A", nameBn: null },
      user: { id: users.viewer_a },
      permissions: new Set(["stock.view"]),
      branches: [{ id: branches.A1, code: "A1", name: "Main", nameBn: null }],
    } as unknown as StaffContext;
    await expect(
      addOpeningStock(viewerCtx, napa.id, { branchId: branches.A1!, lines: [] }, newKey()),
    ).rejects.toMatchObject({ status: 403 });
    await expect(reverseOpeningStock(viewerCtx, soon.id)).rejects.toMatchObject({ status: 403 });
    await expectLedgerMatchesBalances();
  });

  it("a product with stock keeps its stock unit and cannot be deleted; inactive products take no stock", async () => {
    const fresh = async (id: string) =>
      (
        (await (
          await listProducts(req("GET", `/api/v1/products?q=`, { who: "owner_a" }), noParams)
        ).json()) as {
          items: (P & { name: string })[];
        }
      ).items.find((p) => p.id === id)!;
    const edit = (p: P & { name?: string }, unitId: string) =>
      patchProduct(
        req("PATCH", `/api/v1/products/${p.id}`, {
          who: "owner_a",
          body: {
            name: p.name ?? "Napa",
            barcodeType: "c128",
            unitId,
            purchasePrice: "0.80",
            sellingPrice: "1.30",
            packs: [],
            barcodes: [],
            expectedUpdatedAt: p.updatedAt,
          },
        }),
        idParams(p.id),
      );
    const current = await fresh(napa.id);
    const frozen = await edit(current, unitA2);
    expect(frozen.status).toBe(409);
    const err = await errOf(frozen);
    expect(err.error.code).toBe("PRODUCT_HAS_STOCK");
    expect(err.error.details).toEqual([
      { path: "unitId", message: "The stock unit cannot change once the product has stock" },
    ]);
    // Other fields still change, and the refused edit changed nothing.
    expect((await fresh(napa.id)).updatedAt).toBe(current.updatedAt);
    expect((await edit(current, unitA)).status).toBe(200);
    // A product without stock history may still change its unit.
    const plain = await makeProduct("owner_a", "Plain", unitA);
    expect((await edit({ ...plain, name: "Plain" }, unitA2)).status).toBe(200);
    const del = await deleteProduct(
      req("DELETE", `/api/v1/products/${napa.id}`, { who: "owner_a" }),
      idParams(napa.id),
    );
    expect(del.status).toBe(409);
    expect((await errOf(del)).error.code).toBe("PRODUCT_IN_USE");
    // Inactive product.
    const idle = await makeProduct("owner_a", "Idle", unitA);
    await putStatus(
      req("PUT", `/api/v1/products/${idle.id}/status`, {
        who: "owner_a",
        body: { active: false, expectedUpdatedAt: idle.updatedAt },
      }),
      idParams(idle.id),
    );
    const res = await open("owner_a", idle.id, { branchId: branches.A1, lines: [line()] });
    expect(res.status).toBe(409);
    expect((await errOf(res)).error.code).toBe("PRODUCT_INACTIVE");
    await expectLedgerMatchesBalances();
  });
});
