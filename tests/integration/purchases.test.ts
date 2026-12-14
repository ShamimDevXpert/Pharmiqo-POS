import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DELETE as deleteContact } from "@/app/api/v1/contacts/[id]/route";
import { PUT as putContactStatus } from "@/app/api/v1/contacts/[id]/status/route";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { DELETE as deleteProduct, PATCH as patchProduct } from "@/app/api/v1/products/[id]/route";
import { PUT as putProductStatus } from "@/app/api/v1/products/[id]/status/route";
import { GET as getStock } from "@/app/api/v1/products/[id]/stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postReceive } from "@/app/api/v1/purchases/[id]/receive/route";
import {
  DELETE as deletePurchase,
  GET as getPurchase,
  PATCH as patchPurchase,
} from "@/app/api/v1/purchases/[id]/route";
import { GET as exportPurchases } from "@/app/api/v1/purchases/export/route";
import { GET as searchProducts } from "@/app/api/v1/purchases/products/route";
import { GET as listPurchases, POST as postPurchase } from "@/app/api/v1/purchases/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import {
  auditEvent,
  batch,
  branch,
  purchase,
  purchaseLine,
  role,
  rolePermission,
  stockBalance,
  stockMovement,
} from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { purchaseFilterOptions, purchaseFormOptions } from "@/server/domain/purchases";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Purchase-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const TODAY = businessDate(new Date());
const YEAR = TODAY.slice(0, 4);
let orgA = "";
let tablet = "";
let strip = "";
let box = "";
let tabletB = "";
let supplier = "";
let supplier2 = "";
let inactiveSupplier = "";
let customerOnly = "";
let supplierB = "";
let napa: P;
let seclo: P;
let plain: P;
let productB: P;
let keySeq = 0;
const newKey = () => `purchase-key-${String(++keySeq).padStart(6, "0")}`;

type ErrBody = {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
};
type P = { id: string; updatedAt: string };
type Line = {
  id: string;
  lineNo: number;
  productId: string;
  productName: string;
  unitId: string;
  unitShortName: string;
  stockUnitShortName: string;
  packQuantity: number;
  enteredQuantity: number;
  quantity: number;
  unitCost: number;
  lineTotal: number;
  lotNumber: string | null;
  expiryDate: string | null;
  noExpiry: boolean;
  batchId: string | null;
};
type Purchase = {
  id: string;
  referenceNo: string;
  purchaseDate: string;
  status: "ordered" | "received";
  branchId: string;
  branchName: string;
  supplierId: string;
  supplierName: string;
  subtotal: number;
  discountAmount: number;
  total: number;
  discountType: string;
  discountValue: number;
  payTermValue: number | null;
  payTermUnit: string | null;
  note: string | null;
  addedBy: string | null;
  receivedAt: string | null;
  updatedAt: string;
  lines: Line[];
};
type Result = { id: string; referenceNo: string; status: string };
type List = { items: Purchase[]; total: number; grandTotal: number };

function req(
  method: string,
  path: string,
  opts: { who?: string; body?: unknown; key?: string } = {},
) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) headers.cookie = cookies[opts.who]!;
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const errOf = async (res: Response) => (await res.json()) as ErrBody;
const paths = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(422);
  return ((await errOf(res)).error.details ?? []).map((d) => d.path).sort();
};

const line = (over: Record<string, unknown> = {}) => ({
  productId: napa.id,
  unitId: tablet,
  quantity: "100",
  unitCost: "0.80",
  lotNumber: "L-1",
  expiryDate: "2030-06-30",
  ...over,
});
const body = (over: Record<string, unknown> = {}) => ({
  branchId: branches.A1,
  supplierId: supplier,
  referenceNo: "",
  purchaseDate: TODAY,
  status: "ordered",
  payTermValue: "",
  payTermUnit: "",
  discount: { type: "none", value: "" },
  note: "",
  lines: [line()],
  ...over,
});
const create = (who: string | undefined, b: unknown, key: string | undefined = newKey()) =>
  postPurchase(req("POST", "/api/v1/purchases", { who, body: b, key }), noParams);
const created = async (who: string, b: unknown) => {
  const res = await create(who, b);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Result;
};
const get = (who: string, id: string) =>
  getPurchase(req("GET", `/api/v1/purchases/${id}`, { who }), idParams(id));
const fetched = async (who: string, id: string) => {
  const res = await get(who, id);
  expect(res.status).toBe(200);
  return (await res.json()) as Purchase;
};
const patch = (who: string, id: string, b: unknown) =>
  patchPurchase(req("PATCH", `/api/v1/purchases/${id}`, { who, body: b }), idParams(id));
const remove = (who: string, id: string) =>
  deletePurchase(req("DELETE", `/api/v1/purchases/${id}`, { who }), idParams(id));
const receive = (who: string, id: string, expectedUpdatedAt: string) =>
  postReceive(
    req("POST", `/api/v1/purchases/${id}/receive`, { who, body: { expectedUpdatedAt } }),
    idParams(id),
  );
const list = async (who: string, qs = "") => {
  const res = await listPurchases(req("GET", `/api/v1/purchases?${qs}`, { who }), noParams);
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as List;
};
const stockTotal = async (productId: string) => {
  const res = await getStock(
    req("GET", `/api/v1/products/${productId}/stock`, { who: "owner_a" }),
    idParams(productId),
  );
  return (await res.json()) as {
    total: number;
    branches: { id: string; quantity: number }[];
    batches: {
      id: string;
      quantity: number;
      unitCost: number;
      source: string;
      reversible: boolean;
      lotNumber: string | null;
      expiryDate: string | null;
    }[];
  };
};
const countPurchases = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from purchase`)[0]!.n;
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
  const makeRole = async (name: string, permissions: string[]) => {
    const [r] = await db.insert(role).values({ organizationId: orgA, name }).returning();
    await db
      .insert(rolePermission)
      .values(permissions.map((permission) => ({ roleId: r!.id, permission })));
  };
  await makeRole("Purchase Viewer", ["dashboard.view", "purchases.view"]);
  await makeRole("Buyer", ["dashboard.view", "purchases.view", "purchases.manage"]);
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["buyer_a1", orgA, "Buyer", "A1"],
    ["viewer_a", orgA, "Purchase Viewer", null],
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
    const res = await authPost(
      "/sign-in/username",
      { username, password: PASSWORD },
      { ip: freshIp() },
    );
    cookies[username] = cookieFrom(res);
  }
  const post = async <T>(
    handler: (r: Request, p: typeof noParams) => Promise<Response>,
    who: string,
    path: string,
    b: unknown,
  ) => {
    const res = await handler(req("POST", path, { who, body: b }), noParams);
    expect(res.status, await res.clone().text()).toBe(201);
    return (await res.json()) as T;
  };
  const unitOf = async (who: string, name: string) =>
    (
      await post<P>(postUnit, who, "/api/v1/units", {
        name,
        shortName: name.slice(0, 3),
        allowDecimal: false,
      })
    ).id;
  tablet = await unitOf("owner_a", "Tablet");
  strip = await unitOf("owner_a", "Strip");
  box = await unitOf("owner_a", "Box");
  tabletB = await unitOf("owner_b", "Tablet");
  const contactOf = async (who: string, over: Record<string, unknown>) =>
    (
      await post<P>(postContact, who, "/api/v1/contacts", {
        type: "supplier",
        kind: "business",
        businessName: "Popular Pharma",
        firstName: "Kamal",
        mobile: "01812345678",
        payTermValue: "30",
        payTermUnit: "days",
        ...over,
      })
    ).id;
  supplier = await contactOf("owner_a", {});
  supplier2 = await contactOf("owner_a", { businessName: "Square Depot", type: "both" });
  const off = await post<P>(postContact, "owner_a", "/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: "Closed Traders",
    mobile: "01812345679",
  });
  inactiveSupplier = off.id;
  const res = await putContactStatus(
    req("PUT", `/api/v1/contacts/${off.id}/status`, {
      who: "owner_a",
      body: { active: false, expectedUpdatedAt: off.updatedAt },
    }),
    idParams(off.id),
  );
  expect(res.status, await res.clone().text()).toBe(200);
  customerOnly = await contactOf("owner_a", {
    type: "customer",
    kind: "individual",
    businessName: "",
    firstName: "Rahim",
    payTermValue: "",
    payTermUnit: "",
  });
  supplierB = await contactOf("owner_b", {});
  const productOf = (who: string, name: string, unitId: string, packs: unknown[]) =>
    post<P>(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId,
      purchasePrice: "0.80",
      sellingPrice: "1.20",
      packs,
      barcodes: [],
    });
  napa = await productOf("owner_a", "Napa", tablet, [
    { unitId: strip, quantity: "10" },
    { unitId: box, quantity: "100" },
  ]);
  seclo = await productOf("owner_a", "Seclo", tablet, [{ unitId: strip, quantity: "14" }]);
  plain = await productOf("owner_a", "Plain", tablet, []);
  productB = await productOf("owner_b", "Napa B", tabletB, []);
});

afterAll(async () => {
  await sql.end();
});

describe("purchases (M04.02)", () => {
  it("default roles: Manager has the purchase permissions, Cashier has none", async () => {
    const rows = await db
      .select({ role: role.name, permission: rolePermission.permission })
      .from(rolePermission)
      .innerJoin(role, eq(role.id, rolePermission.roleId))
      .where(eq(role.organizationId, orgA));
    const of = (name: string) =>
      rows.filter((r) => r.role === name && r.permission.startsWith("purchases.")).length;
    expect(of("Manager")).toBe(4);
    expect(of("Cashier")).toBe(0);
  });

  it("refuses the signed-out, the unpermitted and a missing request key", async () => {
    expect((await create(undefined, body())).status).toBe(401);
    expect((await create("cashier_a", body())).status).toBe(403);
    expect((await create("viewer_a", body())).status).toBe(403);
    const cashierList = await listPurchases(
      req("GET", "/api/v1/purchases", { who: "cashier_a" }),
      noParams,
    );
    expect(cashierList.status).toBe(403);
    const search = (who: string) =>
      searchProducts(req("GET", "/api/v1/purchases/products?q=napa", { who }), noParams);
    expect((await search("viewer_a")).status).toBe(403);
    expect((await search("cashier_a")).status).toBe(403);
    const noKey = await postPurchase(
      req("POST", "/api/v1/purchases", { who: "owner_a", body: body() }),
      noParams,
    );
    expect(noKey.status).toBe(422);
    expect(await countPurchases()).toBe(0);
  });

  it("names every invalid field and saves nothing", async () => {
    expect(
      await paths(
        await create(
          "owner_a",
          body({
            branchId: "x",
            supplierId: "",
            referenceNo: "PO 1; drop",
            purchaseDate: "2026-02-31",
            status: "posted",
            payTermValue: "30",
            discount: { type: "percent", value: "100.01" },
            note: "n".repeat(501),
            lines: [
              line({ quantity: "0", unitCost: "1.234", lotNumber: "L".repeat(41) }),
              line({ quantity: "1.5", unitCost: "-1", expiryDate: "2030-02-30" }),
              line({ productId: "nope", unitId: "nope", quantity: "1000001" }),
            ],
          }),
        ),
      ),
    ).toEqual(
      [
        "branchId",
        "supplierId",
        "referenceNo",
        "purchaseDate",
        "status",
        "discount.value",
        "note",
        "lines.0.quantity",
        "lines.0.unitCost",
        "lines.0.lotNumber",
        "lines.1.quantity",
        "lines.1.unitCost",
        "lines.1.expiryDate",
        "lines.2.productId",
        "lines.2.unitId",
        "lines.2.quantity",
      ].sort(),
    );
    expect(await paths(await create("owner_a", body({ payTermValue: "30" })))).toEqual([
      "payTermUnit",
    ]);
    expect(await paths(await create("owner_a", body({ payTermUnit: "days" })))).toEqual([
      "payTermValue",
    ]);
    expect(await paths(await create("owner_a", body({ lines: [] })))).toEqual(["lines"]);
    expect(
      await paths(
        await create("owner_a", body({ lines: Array.from({ length: 101 }, () => line()) })),
      ),
    ).toEqual(["lines"]);
    expect(
      await paths(await create("owner_a", body({ discount: { type: "fixed", value: "1.234" } }))),
    ).toEqual(["discount.value"]);
    expect(await countPurchases()).toBe(0);
  });

  it("checks the purchase against the business: place, date, supplier, products, units", async () => {
    const tomorrow = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const one = async (who: string, over: Record<string, unknown>) =>
      paths(await create(who, body(over)));
    expect(await one("owner_a", { purchaseDate: tomorrow })).toEqual(["purchaseDate"]);
    // A branch the buyer does not work in, a closed branch, another organization's branch.
    expect(await one("buyer_a1", { branchId: branches.A2 })).toEqual(["branchId"]);
    expect(await one("owner_a", { branchId: branches.A3 })).toEqual(["branchId"]);
    expect(await one("owner_a", { branchId: branches.B1 })).toEqual(["branchId"]);
    for (const id of [inactiveSupplier, customerOnly, supplierB, crypto.randomUUID()]) {
      expect(await one("owner_a", { supplierId: id })).toEqual(["supplierId"]);
    }
    expect(await one("owner_a", { lines: [line({ productId: productB.id })] })).toEqual([
      "lines.0.productId",
    ]);
    // A unit that is not this product's stock unit or pack: Seclo has no Box, Plain has no Strip.
    expect(
      await one("owner_a", {
        lines: [
          line(),
          line({ productId: seclo.id, unitId: box }),
          line({ productId: plain.id, unitId: strip }),
          line({ productId: napa.id, unitId: tabletB }),
        ],
      }),
    ).toEqual(["lines.1.unitId", "lines.2.unitId", "lines.3.unitId"]);
    // 10,001 boxes of 100 is more stock units than a line may hold; 10,000 is allowed.
    expect(await one("owner_a", { lines: [line({ unitId: box, quantity: "10001" })] })).toEqual([
      "lines.0.quantity",
    ]);
    // Fixed discount above the subtotal (100 × ৳0.80 = ৳80).
    expect(await one("owner_a", { discount: { type: "fixed", value: "80.01" } })).toEqual([
      "discount.value",
    ]);
    // Received needs an expiry date or "no expiry" on every line; Ordered does not.
    expect(
      await one("owner_a", {
        status: "received",
        lines: [line(), line({ expiryDate: null }), line({ expiryDate: "" })],
      }),
    ).toEqual(["lines.1.expiryDate", "lines.2.expiryDate"]);
    // The largest purchase: 100 lines of ৳99,99,999.99 × 11 passes the limit.
    expect(
      await one("owner_a", {
        lines: Array.from({ length: 100 }, () => line({ quantity: "11", unitCost: "9999999.99" })),
      }),
    ).toEqual(["lines"]);
    expect(await countPurchases()).toBe(0);
    expect((await db.select().from(batch)).length).toBe(0);
  });

  let ordered: Result;

  it("saves an Ordered purchase with server-side totals and no stock", async () => {
    ordered = await created(
      "buyer_a1",
      body({
        payTermValue: "15",
        payTermUnit: "days",
        note: "  First order  ",
        // Figures a client might send are ignored.
        subtotal: 1,
        total: 1,
        discount: { type: "fixed", value: "10" },
        lines: [
          line({ quantity: "100", unitCost: "0.80", lineTotal: 1 }),
          line({ unitId: strip, quantity: "3", unitCost: "7.50", lotNumber: "", expiryDate: null }),
          line({
            productId: seclo.id,
            unitId: strip,
            quantity: "2",
            unitCost: "0",
            noExpiry: true,
          }),
        ],
      }),
    );
    expect(ordered).toMatchObject({ referenceNo: `PO${YEAR}/0001`, status: "ordered" });
    const p = await fetched("buyer_a1", ordered.id);
    expect(p).toMatchObject({
      status: "ordered",
      branchName: "Main",
      supplierName: "Popular Pharma",
      purchaseDate: TODAY,
      payTermValue: 15,
      payTermUnit: "days",
      discountType: "fixed",
      discountValue: 1000,
      subtotal: 8000 + 2250,
      discountAmount: 1000,
      total: 9250,
      note: "First order",
      addedBy: "buyer_a1",
      receivedAt: null,
    });
    expect(
      p.lines.map((l) => [
        l.lineNo,
        l.productName,
        l.unitShortName,
        l.stockUnitShortName,
        l.packQuantity,
        l.enteredQuantity,
        l.quantity,
        l.unitCost,
        l.lineTotal,
        l.lotNumber,
        l.expiryDate,
        l.noExpiry,
        l.batchId,
      ]),
    ).toEqual([
      [1, "Napa", "Tab", "Tab", 1, 100, 100, 80, 8000, "L-1", "2030-06-30", false, null],
      [2, "Napa", "Str", "Tab", 10, 3, 30, 750, 2250, null, null, false, null],
      [3, "Seclo", "Str", "Tab", 14, 2, 28, 0, 0, "L-1", null, true, null],
    ]);
    expect((await db.select().from(batch)).length).toBe(0);
    expect((await db.select().from(stockMovement)).length).toBe(0);
    expect((await stockTotal(napa.id)).total).toBe(0);
    const audit = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityType, "purchase"), eq(auditEvent.entityId, ordered.id)));
    expect(audit.map((a) => a.action)).toEqual(["purchase.created"]);
    expect(audit[0]!.branchId).toBe(branches.A1);
  });

  let receivedNow: Result;

  it("receives at once: one batch per line at its cost after discount, stock posted", async () => {
    receivedNow = await created(
      "manager_a",
      body({
        status: "received",
        referenceNo: "INV-7781",
        discount: { type: "percent", value: "10" },
        lines: [
          // 3 boxes of 100 at ৳70.00: ৳210.00, less 10 % = ৳189.00 → 63 poisha a tablet.
          line({ unitId: box, quantity: "3", unitCost: "70", lotNumber: "BX-1" }),
          // 7 strips of 14 at ৳10.00: ৳70.00, less 10 % = ৳63.00 → 6300 / 98 = 64.29 → 64.
          line({
            productId: seclo.id,
            unitId: strip,
            quantity: "7",
            unitCost: "10",
            lotNumber: "",
            expiryDate: null,
            noExpiry: true,
          }),
          // Free goods.
          line({ quantity: "5", unitCost: "0", lotNumber: "FREE", expiryDate: "2029-01-31" }),
        ],
      }),
    );
    expect(receivedNow).toMatchObject({ referenceNo: "INV-7781", status: "received" });
    const p = await fetched("owner_a", receivedNow.id);
    expect(p).toMatchObject({
      status: "received",
      subtotal: 28000,
      discountAmount: 2800,
      total: 25200,
    });
    expect(p.receivedAt).not.toBeNull();
    expect(p.lines.every((l) => l.batchId)).toBe(true);
    const batches = await db.select().from(batch);
    const byId = new Map(batches.map((b) => [b.id, b]));
    expect(
      p.lines.map((l) => {
        const b = byId.get(l.batchId!)!;
        return [b.productId, b.lotNumber, b.expiryDate, b.unitCost, b.source];
      }),
    ).toEqual([
      [napa.id, "BX-1", "2030-06-30", 63, "purchase"],
      [seclo.id, null, null, 64, "purchase"],
      [napa.id, "FREE", "2029-01-31", 0, "purchase"],
    ]);
    const moves = await db.select().from(stockMovement);
    expect(
      moves
        .map((m) => [m.type, m.quantity, m.unitCost, m.branchId === branches.A1, m.note])
        .sort((a, b) => Number(a[1]) - Number(b[1])),
    ).toEqual([
      ["purchase", 5, 0, true, "INV-7781"],
      ["purchase", 98, 64, true, "INV-7781"],
      ["purchase", 300, 63, true, "INV-7781"],
    ]);
    const napaStock = await stockTotal(napa.id);
    expect(napaStock.total).toBe(305);
    expect(napaStock.branches.find((b) => b.id === branches.A1)!.quantity).toBe(305);
    // First to expire first; purchase batches cannot be reversed like opening stock.
    expect(napaStock.batches.map((b) => [b.lotNumber, b.quantity, b.source, b.reversible])).toEqual(
      [
        ["FREE", 5, "purchase", false],
        ["BX-1", 300, "purchase", false],
      ],
    );
    expect((await stockTotal(seclo.id)).total).toBe(98);
    await expectLedgerMatchesBalances();
    const audit = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityType, "purchase"), eq(auditEvent.entityId, receivedNow.id)));
    expect(audit.map((a) => a.action).sort()).toEqual(["purchase.created", "purchase.received"]);
  });

  it("posts once when the same request arrives twice, and refuses a reused key", async () => {
    const key = newKey();
    const b = body({ status: "received", lines: [line({ productId: plain.id, quantity: "40" })] });
    const [first, second] = await Promise.all([
      create("owner_a", b, key),
      create("owner_a", b, key),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    const r1 = (await first.json()) as Result;
    const r2 = (await second.json()) as Result;
    expect(r2).toEqual(r1);
    const again = await create("owner_a", b, key);
    expect(again.status).toBe(200);
    expect((await again.json()) as Result).toEqual(r1);
    expect((await stockTotal(plain.id)).total).toBe(40);
    const other = await create("owner_a", body({ lines: [line({ quantity: "41" })] }), key);
    expect(other.status).toBe(409);
    expect((await errOf(other)).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect((await list("owner_a", `q=${r1.referenceNo}`)).total).toBe(1);
    await expectLedgerMatchesBalances();
  });

  it("numbers purchases in order, keeps typed references unique and skips a taken number", async () => {
    // 0001 (ordered) and 0002 (the idempotent one) exist; INV-7781 was typed.
    const dup = await create("owner_a", body({ referenceNo: "inv-7781" }));
    expect(dup.status).toBe(409);
    const e = await errOf(dup);
    expect(e.error.code).toBe("REFERENCE_TAKEN");
    expect(e.error.details).toEqual([
      { path: "referenceNo", message: "This reference no. is already used" },
    ]);
    // A failed purchase does not use up a number.
    const failed = await create("owner_a", body({ supplierId: customerOnly }));
    expect(failed.status).toBe(422);
    // Someone types the next number by hand: the generator steps over it.
    await created("owner_a", body({ referenceNo: `po${YEAR}/0003` }));
    const next = await created("owner_a", body());
    expect(next.referenceNo).toBe(`PO${YEAR}/0004`);
    const many = await Promise.all(Array.from({ length: 8 }, () => create("manager_a", body())));
    expect(many.map((r) => r.status)).toEqual(Array(8).fill(201));
    const refs = await Promise.all(many.map(async (r) => ((await r.json()) as Result).referenceNo));
    expect(new Set(refs).size).toBe(8);
    expect([...refs].sort()).toEqual(
      Array.from({ length: 8 }, (_, i) => `PO${YEAR}/${String(i + 5).padStart(4, "0")}`),
    );
    // Another organization has its own numbering.
    const b = await created(
      "owner_b",
      body({
        branchId: branches.B1,
        supplierId: supplierB,
        lines: [line({ productId: productB.id, unitId: tabletB })],
      }),
    );
    expect(b.referenceNo).toBe(`PO${YEAR}/0001`);
  });

  it("edits an Ordered purchase, guards against stale edits, and keeps its reference", async () => {
    const before = await fetched("owner_a", ordered.id);
    const edit = (over: Record<string, unknown> = {}) =>
      body({
        supplierId: supplier2,
        branchId: branches.A2,
        expectedUpdatedAt: before.updatedAt,
        discount: { type: "percent", value: "5" },
        lines: [line({ productId: seclo.id, unitId: strip, quantity: "4", unitCost: "9.99" })],
        ...over,
      });
    // The buyer works only in A1: they cannot move the purchase to A2.
    expect(await paths(await patch("buyer_a1", ordered.id, edit()))).toEqual(["branchId"]);
    expect((await patch("viewer_a", ordered.id, edit())).status).toBe(403);
    const stale = await patch(
      "owner_a",
      ordered.id,
      edit({ expectedUpdatedAt: new Date(Date.parse(before.updatedAt) - 1).toISOString() }),
    );
    expect(stale.status).toBe(409);
    expect((await errOf(stale)).error.code).toBe("STALE");
    const taken = await patch("owner_a", ordered.id, edit({ referenceNo: "INV-7781" }));
    expect(taken.status).toBe(409);
    expect((await errOf(taken)).error.code).toBe("REFERENCE_TAKEN");
    expect((await fetched("owner_a", ordered.id)).updatedAt).toBe(before.updatedAt);

    const res = await patch("owner_a", ordered.id, edit());
    expect(res.status, await res.clone().text()).toBe(200);
    const after = (await res.json()) as Purchase;
    expect(after).toMatchObject({
      referenceNo: `PO${YEAR}/0001`,
      status: "ordered",
      branchName: "Second",
      supplierName: "Square Depot",
      payTermValue: null,
      subtotal: 3996,
      discountAmount: 200, // 199.8 rounds half up
      total: 3796,
      note: null,
    });
    expect(after.lines).toHaveLength(1);
    expect(after.lines[0]).toMatchObject({ lineNo: 1, productName: "Seclo", quantity: 56 });
    expect(after.updatedAt).not.toBe(before.updatedAt);
    expect(
      (await db.select().from(purchaseLine).where(eq(purchaseLine.purchaseId, ordered.id))).length,
    ).toBe(1);
    // The buyer no longer sees it: it now belongs to a branch they do not work in.
    expect((await get("buyer_a1", ordered.id)).status).toBe(404);
    expect((await patch("buyer_a1", ordered.id, edit())).status).toBe(404);
    const audit = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, ordered.id), eq(auditEvent.action, "purchase.updated")));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toMatchObject({ total: { from: 9250, to: 3796 } });
    expect((await stockTotal(seclo.id)).total).toBe(98);
  });

  it("receives an Ordered purchase once, also when two people press Receive together", async () => {
    const p = await fetched("owner_a", ordered.id);
    expect((await receive("viewer_a", p.id, p.updatedAt)).status).toBe(403);
    expect((await receive("buyer_a1", p.id, p.updatedAt)).status).toBe(404);
    const old = await receive("owner_a", p.id, new Date(Date.parse(p.updatedAt) - 5).toISOString());
    expect((await errOf(old)).error.code).toBe("STALE");
    const both = await Promise.all([
      receive("owner_a", p.id, p.updatedAt),
      receive("manager_a", p.id, p.updatedAt),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = both.find((r) => r.status === 409)!;
    expect((await errOf(lost)).error.code).toBe("ALREADY_RECEIVED");
    const won = (await both.find((r) => r.status === 200)!.json()) as Purchase;
    expect(won.status).toBe("received");
    // 56 tablets for ৳37.96 → 67.79 → 68 poisha, at the Second branch.
    const [b] = await db.select().from(batch).where(eq(batch.id, won.lines[0]!.batchId!));
    expect(b).toMatchObject({ unitCost: 68, source: "purchase", lotNumber: "L-1" });
    const balances = await db.select().from(stockBalance).where(eq(stockBalance.batchId, b!.id));
    expect(balances.map((x) => [x.branchId, x.quantity])).toEqual([[branches.A2, 56]]);
    expect((await stockTotal(seclo.id)).total).toBe(98 + 56);
    await expectLedgerMatchesBalances();
    const again = await receive("owner_a", p.id, won.updatedAt);
    expect(again.status).toBe(409);
  });

  it("never changes a received purchase: API, and the database itself", async () => {
    const p = await fetched("owner_a", receivedNow.id);
    const edit = await patch("owner_a", p.id, body({ expectedUpdatedAt: p.updatedAt }));
    expect(edit.status).toBe(409);
    expect((await errOf(edit)).error.code).toBe("PURCHASE_RECEIVED");
    const del = await remove("owner_a", p.id);
    expect(del.status).toBe(409);
    expect((await errOf(del)).error.code).toBe("PURCHASE_RECEIVED");
    await expect(
      sql`update purchase set total = 1, subtotal = 1, discount_amount = 0 where id = ${p.id}`,
    ).rejects.toThrow(/received/);
    await expect(sql`delete from purchase where id = ${p.id}`).rejects.toThrow(/received/);
    await expect(
      sql`update purchase_line set lot_number = 'X' where purchase_id = ${p.id}`,
    ).rejects.toThrow(/received/);
    await expect(sql`delete from purchase_line where purchase_id = ${p.id}`).rejects.toThrow(
      /received/,
    );
    await expect(
      sql`insert into purchase_line (organization_id, purchase_id, line_no, product_id, unit_id, pack_quantity, entered_quantity, quantity, unit_cost, line_total)
          values (${orgA}, ${p.id}, 99, ${napa.id}, ${tablet}, 1, 1, 1, 1, 1)`,
    ).rejects.toThrow(/received/);
    expect(await fetched("owner_a", p.id)).toEqual(p);
    // The totals rule holds in the database too.
    await expect(
      db.insert(purchase).values({
        organizationId: orgA,
        branchId: branches.A1!,
        supplierId: supplier,
        referenceNo: "BAD-1",
        purchaseDate: TODAY,
        subtotal: 100,
        discountAmount: 10,
        total: 100,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(purchase).values({
        organizationId: orgA,
        branchId: branches.B1!,
        supplierId: supplier,
        referenceNo: "BAD-2",
        purchaseDate: TODAY,
        subtotal: 0,
        discountAmount: 0,
        total: 0,
      }),
    ).rejects.toThrow();
  });

  it("refuses to receive when expiry is missing, a product went inactive or its packs changed", async () => {
    const make = async (lines: unknown[]) => {
      const r = await created("owner_a", body({ lines }));
      return fetched("owner_a", r.id);
    };
    const noExpiry = await make([line({ expiryDate: null })]);
    const r1 = await receive("owner_a", noExpiry.id, noExpiry.updatedAt);
    expect(r1.status).toBe(409);
    expect((await errOf(r1)).error.code).toBe("EXPIRY_MISSING");

    // A product of its own, so that the other tests are not disturbed.
    const createProduct = await postProduct(
      req("POST", "/api/v1/products", {
        who: "owner_a",
        body: {
          name: "Changer",
          barcodeType: "c128",
          unitId: tablet,
          sellingPrice: "2",
          packs: [{ unitId: strip, quantity: "10" }],
          barcodes: [],
        },
      }),
      noParams,
    );
    const changer = (await createProduct.json()) as P & Record<string, unknown>;
    const p = await make([line({ productId: changer.id, unitId: strip, quantity: "2" })]);
    const off = await putProductStatus(
      req("PUT", `/api/v1/products/${changer.id}/status`, {
        who: "owner_a",
        body: { active: false, expectedUpdatedAt: changer.updatedAt },
      }),
      idParams(changer.id),
    );
    expect(off.status, await off.clone().text()).toBe(200);
    const offP = (await off.json()) as P;
    const r2 = await receive("owner_a", p.id, p.updatedAt);
    expect((await errOf(r2)).error.code).toBe("PRODUCT_INACTIVE");
    const on = await putProductStatus(
      req("PUT", `/api/v1/products/${changer.id}/status`, {
        who: "owner_a",
        body: { active: true, expectedUpdatedAt: offP.updatedAt },
      }),
      idParams(changer.id),
    );
    const onP = (await on.json()) as P;
    // The strip becomes 12 tablets: the saved line (2 strips = 20 tablets) is no longer right.
    const repack = await patchProduct(
      req("PATCH", `/api/v1/products/${changer.id}`, {
        who: "owner_a",
        body: {
          name: "Changer",
          barcodeType: "c128",
          unitId: tablet,
          sellingPrice: "2",
          packs: [{ unitId: strip, quantity: "12" }],
          barcodes: [],
          expectedUpdatedAt: onP.updatedAt,
        },
      }),
      idParams(changer.id),
    );
    expect(repack.status, await repack.clone().text()).toBe(200);
    const r3 = await receive("owner_a", p.id, p.updatedAt);
    expect(r3.status).toBe(409);
    expect((await errOf(r3)).error.code).toBe("PURCHASE_UNITS_CHANGED");
    expect((await fetched("owner_a", p.id)).status).toBe("ordered");
    // Saving it again takes the new pack size; choosing Received posts 24 tablets.
    const saved = await patch(
      "owner_a",
      p.id,
      body({
        status: "received",
        expectedUpdatedAt: p.updatedAt,
        lines: [line({ productId: changer.id, unitId: strip, quantity: "2" })],
      }),
    );
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(((await saved.json()) as Purchase).lines[0]).toMatchObject({ quantity: 24 });
    expect((await stockTotal(changer.id)).total).toBe(24);
    await expectLedgerMatchesBalances();
    // A product or supplier on a purchase cannot be deleted.
    const delProduct = await deleteProduct(
      req("DELETE", `/api/v1/products/${napa.id}`, { who: "owner_a" }),
      idParams(napa.id),
    );
    expect((await errOf(delProduct)).error.code).toBe("PRODUCT_IN_USE");
    const delSupplier = await deleteContact(
      req("DELETE", `/api/v1/contacts/${supplier}`, { who: "owner_a" }),
      idParams(supplier),
    );
    expect((await errOf(delSupplier)).error.code).toBe("CONTACT_IN_USE");
  });

  it("deletes an Ordered purchase with its lines, and leaves an audit entry", async () => {
    const r = await created("owner_a", body({ referenceNo: "TO-DELETE" }));
    expect((await remove("viewer_a", r.id)).status).toBe(403);
    expect((await remove("owner_b", r.id)).status).toBe(404);
    expect((await remove("owner_a", "not-an-id")).status).toBe(404);
    expect((await remove("owner_a", r.id)).status).toBe(204);
    expect((await get("owner_a", r.id)).status).toBe(404);
    expect(
      (await db.select().from(purchaseLine).where(eq(purchaseLine.purchaseId, r.id))).length,
    ).toBe(0);
    const audit = await db
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.entityId, r.id), eq(auditEvent.action, "purchase.deleted")));
    expect(audit[0]!.data).toMatchObject({ referenceNo: "TO-DELETE", total: 8000 });
    // The reference is free again.
    await created("owner_a", body({ referenceNo: "TO-DELETE" }));
  });

  it("keeps organizations and branches apart", async () => {
    const mine = await list("owner_b");
    expect(mine.total).toBe(1);
    expect(mine.items[0]!.supplierName).toBe("Popular Pharma");
    for (const id of [ordered.id, receivedNow.id]) {
      expect((await get("owner_b", id)).status).toBe(404);
      const p = await fetched("owner_a", id);
      expect((await patch("owner_b", id, body({ expectedUpdatedAt: p.updatedAt }))).status).toBe(
        404,
      );
      expect((await receive("owner_b", id, p.updatedAt)).status).toBe(404);
    }
    const all = await list("owner_a", "pageSize=100");
    const a1 = await list("buyer_a1", "pageSize=100");
    expect(a1.total).toBeLessThan(all.total);
    expect(a1.items.every((p) => p.branchName === "Main")).toBe(true);
    expect(all.items.some((p) => p.branchName === "Second")).toBe(true);
    // Asking for another branch by id gives nothing rather than a leak.
    expect((await list("buyer_a1", `branch=${branches.A2}`)).total).toBe(0);
    expect((await list("owner_a", `branch=${branches.B1}`)).total).toBe(0);
  });

  it("lists with filters, search, sort, paging and a grand total; exports the same rows", async () => {
    const all = await list("owner_a", "pageSize=100");
    expect(all.grandTotal).toBe(all.items.reduce((n, p) => n + p.total, 0));
    // Newest date first, then newest added.
    expect(all.items[0]!.referenceNo).toBe("TO-DELETE");
    const got = await list("owner_a", "status=received&pageSize=100");
    expect(got.items.every((p) => p.status === "received")).toBe(true);
    expect(got.total).toBe(4);
    expect((await list("owner_a", "status=ordered&pageSize=100")).total).toBe(all.total - 4);
    const sq = await list("owner_a", `supplier=${supplier2}`);
    expect(sq.items.map((p) => p.referenceNo)).toEqual([`PO${YEAR}/0001`]);
    expect((await list("owner_a", `branch=${branches.A2}`)).total).toBe(1);
    expect((await list("owner_a", "q=inv-77")).items.map((p) => p.referenceNo)).toEqual([
      "INV-7781",
    ]);
    expect((await list("owner_a", "q=square")).total).toBe(1);
    expect((await list("owner_a", "q=100%25")).total).toBe(0);
    // Dates as typed (DD-MM-YYYY) or ISO.
    const [y, m, d] = TODAY.split("-");
    expect((await list("owner_a", `from=${d}-${m}-${y}&to=${TODAY}&pageSize=100`)).total).toBe(
      all.total,
    );
    expect((await list("owner_a", "to=2020-01-01")).total).toBe(0);
    expect((await list("owner_a", "from=2999-01-01")).total).toBe(0);
    const bad = await listPurchases(
      req("GET", "/api/v1/purchases?from=31-02-2026", { who: "owner_a" }),
      noParams,
    );
    expect(bad.status).toBe(422);
    const byTotal = await list("owner_a", "sort=total&dir=desc&pageSize=10");
    expect(byTotal.items[0]!.referenceNo).toBe("INV-7781");
    expect(byTotal.items).toHaveLength(10);
    expect(byTotal.total).toBe(all.total);
    const page2 = await list("owner_a", "sort=reference&dir=asc&pageSize=10&page=2");
    const page1 = await list("owner_a", "sort=reference&dir=asc&pageSize=10");
    expect(new Set([...page1.items, ...page2.items].map((p) => p.id)).size).toBe(
      page1.items.length + page2.items.length,
    );
    expect(page1.items[0]!.referenceNo).toBe("INV-7781");

    const csv = await exportPurchases(
      req("GET", "/api/v1/purchases/export?status=received&sort=total&dir=desc", {
        who: "viewer_a",
      }),
      noParams,
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toContain(`purchases-${TODAY}.csv`);
    const rows = (await csv.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe(
      "Date,Reference No,Location,Supplier,Purchase Status,Subtotal,Discount,Grand Total,Paid,Payment Due,Payment Status,Due Date,Added By,Added On",
    );
    expect(rows[1]).toBe(
      `${d}-${m}-${y},INV-7781,Main,Popular Pharma,Received,280.00,28.00,252.00,0.00,252.00,Due,,manager_a,${d}-${m}-${y}`,
    );
    const xlsx = await exportPurchases(
      req("GET", "/api/v1/purchases/export?format=xlsx", { who: "owner_a" }),
      noParams,
    );
    expect(xlsx.headers.get("content-type")).toContain("spreadsheetml");
    const denied = await exportPurchases(
      req("GET", "/api/v1/purchases/export", { who: "cashier_a" }),
      noParams,
    );
    expect(denied.status).toBe(403);
  });

  it("offers the picker a product's units and default cost, active products only", async () => {
    const res = await searchProducts(
      req("GET", "/api/v1/purchases/products?q=napa", { who: "buyer_a1" }),
      noParams,
    );
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as {
      items: {
        id: string;
        purchasePrice: number;
        units: { shortName: string; quantity: number }[];
      }[];
    };
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: napa.id, purchasePrice: 80 });
    expect(items[0]!.units.map((u) => [u.shortName, u.quantity])).toEqual([
      ["Tab", 1],
      ["Str", 10],
      ["Box", 100],
    ]);
    const other = await searchProducts(
      req("GET", "/api/v1/purchases/products?q=napa", { who: "owner_b" }),
      noParams,
    );
    expect(((await other.json()) as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([
      productB.id,
    ]);
  });

  it("offers the form active suppliers and the caller's branches; the filters every supplier", async () => {
    const ctxOf = async (who: string) =>
      (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;
    const form = await purchaseFormOptions(await ctxOf("buyer_a1"));
    expect(form.branches.map((b) => b.name)).toEqual(["Main"]);
    expect(form.suppliers.map((x) => x.name)).toEqual(["Popular Pharma", "Square Depot"]);
    expect(form.suppliers[0]).toMatchObject({ payTermValue: 30, payTermUnit: "days" });
    const filters = await purchaseFilterOptions(await ctxOf("viewer_a"));
    expect(filters.branches.map((b) => b.name)).toEqual(["Main", "Second"]);
    expect(filters.suppliers.map((x) => x.name)).toEqual([
      "Closed Traders",
      "Popular Pharma",
      "Square Depot",
    ]);
    await expect(purchaseFormOptions(await ctxOf("viewer_a"))).rejects.toThrow();
    await expect(purchaseFilterOptions(await ctxOf("cashier_a"))).rejects.toThrow();
  });
});
