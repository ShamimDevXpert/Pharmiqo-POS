import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { GET as getStock } from "@/app/api/v1/products/[id]/stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postReverseSettlement } from "@/app/api/v1/purchase-return-settlements/[id]/reverse/route";
import { GET as getReturn } from "@/app/api/v1/purchase-returns/[id]/route";
import { POST as postSettlement } from "@/app/api/v1/purchase-returns/[id]/settlements/route";
import { GET as exportReturns } from "@/app/api/v1/purchase-returns/export/route";
import { GET as listReturns, POST as postReturn } from "@/app/api/v1/purchase-returns/route";
import {
  GET as getPayments,
  POST as postPayment,
} from "@/app/api/v1/purchases/[id]/payments/route";
import { GET as getReturnable } from "@/app/api/v1/purchases/[id]/returnable/route";
import { GET as getPurchase } from "@/app/api/v1/purchases/[id]/route";
import { POST as postPurchase } from "@/app/api/v1/purchases/route";
import { POST as postReverse } from "@/app/api/v1/supplier-payments/[id]/reverse/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { returnAmount } from "@/lib/purchase-returns";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import {
  auditEvent,
  branch,
  purchaseReturn,
  purchaseReturnLine,
  purchaseReturnSettlement,
  role,
  rolePermission,
  stockMovement,
} from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import {
  purchasesToReturn,
  returnsOfPurchase,
  supplierReturnDue,
} from "@/server/domain/purchase-returns";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Return-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const TODAY = businessDate(new Date());
const YEAR = TODAY.slice(0, 4);
const daysAgo = (n: number) => {
  const [y, m, d] = TODAY.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};
let orgA = "";
let tablet = "";
let napa = "";
let seclo = "";
let supplier = "";
let supplier2 = "";
let customerOnly = "";
let supplierB = "";
let keySeq = 0;
const newKey = () => `return-key-${String(++keySeq).padStart(6, "0")}`;

type ErrBody = {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
};
type PLine = { id: string; lineNo: number; productId: string; quantity: number; batchId: string };
type Purchase = { id: string; referenceNo: string; total: number; due: number; lines: PLine[] };
type ReturnableLine = {
  purchaseLineId: string;
  lineNo: number;
  quantity: number;
  returned: number;
  inStock: number;
  returnable: number;
  net: number;
  batchId: string;
  batchUnitCost: number;
};
type Returnable = { purchaseId: string; referenceNo: string; lines: ReturnableLine[] };
type Result = { id: string; referenceNo: string; total: number };
type Settlement = {
  id: string;
  amount: number;
  method: string;
  paidOn: string;
  reference: string | null;
  note: string | null;
  reversesId: string | null;
  reversed: boolean;
};
type View = {
  id: string;
  referenceNo: string;
  returnDate: string;
  purchaseId: string;
  purchaseReferenceNo: string;
  branchName: string;
  supplierName: string;
  total: number;
  settled: number;
  due: number;
  paymentStatus: string;
  purchaseDue: number;
  note: string | null;
  addedBy: string | null;
  lines: { lineNo: number; productId: string; quantity: number; amount: number }[];
  settlements: Settlement[];
};
type List = { items: View[]; total: number; grandTotal: number; dueTotal: number };
type SettleResult = { id: string; returnId: string; amount: number; due: number };
type Payments = {
  paid: number;
  due: number;
  paymentStatus: string;
  payments: { id: string; amount: number; method: string; reference: string | null }[];
};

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
const issues = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(422);
  return (await errOf(res)).error.details ?? [];
};

const pline = (over: Record<string, unknown> = {}) => ({
  productId: napa,
  unitId: tablet,
  quantity: "10",
  unitCost: "1.00",
  lotNumber: "",
  noExpiry: true,
  ...over,
});
/** A received purchase; by default 10 Napa at ৳1.00. */
const bought = async (over: Record<string, unknown> = {}, who = "owner_a") => {
  const res = await postPurchase(
    req("POST", "/api/v1/purchases", {
      who,
      key: newKey(),
      body: {
        branchId: branches.A1,
        supplierId: supplier,
        referenceNo: "",
        purchaseDate: TODAY,
        status: "received",
        payTermValue: "",
        payTermUnit: "",
        discount: { type: "none", value: "" },
        note: "",
        lines: [pline()],
        ...over,
      },
    }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(201);
  const { id } = (await res.json()) as { id: string };
  const got = await getPurchase(
    req("GET", `/api/v1/purchases/${id}`, { who: "owner_a" }),
    idParams(id),
  );
  return (await got.json()) as Purchase;
};
const returnableOf = async (who: string, id: string) => {
  const res = await getReturnable(
    req("GET", `/api/v1/purchases/${id}/returnable`, { who }),
    idParams(id),
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Returnable;
};
const returnBody = (
  p: Purchase,
  quantities: (number | string)[],
  over: Record<string, unknown> = {},
) => ({
  purchaseId: p.id,
  returnDate: TODAY,
  note: "",
  lines: quantities.flatMap((q, i) =>
    q === 0 ? [] : [{ purchaseLineId: p.lines[i]!.id, quantity: String(q) }],
  ),
  ...over,
});
const send = (who: string | undefined, body: unknown, key = newKey()) =>
  postReturn(req("POST", "/api/v1/purchase-returns", { who, body, key }), noParams);
const returned = async (
  p: Purchase,
  quantities: number[],
  over: Record<string, unknown> = {},
  who = "owner_a",
) => {
  const res = await send(who, returnBody(p, quantities, over));
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as Result;
};
const view = async (who: string, id: string) => {
  const res = await getReturn(req("GET", `/api/v1/purchase-returns/${id}`, { who }), idParams(id));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as View;
};
const settleBody = (over: Record<string, unknown> = {}) => ({
  kind: "refund",
  amount: "1",
  method: "cash",
  paidOn: TODAY,
  reference: "",
  note: "",
  ...over,
});
const settle = (who: string | undefined, id: string, body: unknown, key = newKey()) =>
  postSettlement(
    req("POST", `/api/v1/purchase-returns/${id}/settlements`, { who, body, key }),
    idParams(id),
  );
const settled = async (id: string, over: Record<string, unknown> = {}, who = "owner_a") => {
  const res = await settle(who, id, settleBody(over));
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as SettleResult;
};
const reverse = (who: string, id: string, reason: unknown = "Entered twice") =>
  postReverseSettlement(
    req("POST", `/api/v1/purchase-return-settlements/${id}/reverse`, { who, body: { reason } }),
    idParams(id),
  );
const paymentsOf = async (id: string) => {
  const res = await getPayments(
    req("GET", `/api/v1/purchases/${id}/payments`, { who: "owner_a" }),
    idParams(id),
  );
  return (await res.json()) as Payments;
};
const list = async (who: string, qs = "") => {
  const res = await listReturns(
    req("GET", `/api/v1/purchase-returns?pageSize=100&${qs}`, { who }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as List;
};
const stockOf = async (productId: string) => {
  const res = await getStock(
    req("GET", `/api/v1/products/${productId}/stock`, { who: "owner_a" }),
    idParams(productId),
  );
  return (await res.json()) as { total: number; batches: { id: string; quantity: number }[] };
};
const batchQty = async (productId: string, batchId: string) =>
  (await stockOf(productId)).batches.find((b) => b.id === batchId)?.quantity ?? 0;
const counts = async () =>
  (
    await sql<{ r: number; l: number; s: number; m: number }[]>`
      select (select count(*)::int from purchase_return) as r,
             (select count(*)::int from purchase_return_line) as l,
             (select count(*)::int from purchase_return_settlement) as s,
             (select count(*)::int from stock_movement) as m`
  )[0]!;
async function expectLedgerMatchesBalances() {
  const rows = await sql<{ diff: number }[]>`
    select count(*)::int as diff from (
      select branch_id, batch_id, sum(quantity)::int as q from stock_movement group by 1, 2
    ) m full join stock_balance b using (branch_id, batch_id)
    where m.q is distinct from b.quantity`;
  expect(rows[0]!.diff).toBe(0);
}
/** Stands for a sale until sales exist (M05): takes units of a batch out through the ledger. */
async function takeOut(p: Purchase, line: number, quantity: number) {
  const l = p.lines[line]!;
  await sql`insert into stock_movement (organization_id, branch_id, product_id, batch_id, type, quantity, unit_cost, business_date, note)
            values (${orgA}, ${branches.A1!}, ${l.productId}, ${l.batchId}, 'opening_reversal', ${-quantity}, 0, ${TODAY}, 'test: stands for a sale')`;
  await sql`update stock_balance set quantity = quantity - ${quantity} where batch_id = ${l.batchId} and branch_id = ${branches.A1!}`;
}

beforeAll(async () => {
  await resetTestDatabase();
  orgA = (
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
  const makeRole = async (name: string, permissions: string[]) => {
    const [r] = await db.insert(role).values({ organizationId: orgA, name }).returning();
    await db
      .insert(rolePermission)
      .values(permissions.map((permission) => ({ roleId: r!.id, permission })));
  };
  await makeRole("Purchase Viewer", ["dashboard.view", "purchases.view", "suppliers.view"]);
  await makeRole("Buyer", ["dashboard.view", "purchases.view", "purchases.manage"]);
  await makeRole("Payer", ["dashboard.view", "purchases.view", "purchases.pay"]);
  await makeRole("Returner", ["dashboard.view", "purchases.view", "purchases.return"]);
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["buyer_a", orgA, "Buyer", null],
    ["payer_a1", orgA, "Payer", "A1"],
    ["returner_a1", orgA, "Returner", "A1"],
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
  const post = async (
    handler: (r: Request, p: typeof noParams) => Promise<Response>,
    who: string,
    path: string,
    b: unknown,
  ) => {
    const res = await handler(req("POST", path, { who, body: b }), noParams);
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  tablet = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const tabletB = await post(postUnit, "owner_b", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const contactOf = (who: string, over: Record<string, unknown>) =>
    post(postContact, who, "/api/v1/contacts", {
      type: "supplier",
      kind: "business",
      businessName: "Popular Pharma",
      firstName: "Kamal",
      mobile: "01812345678",
      ...over,
    });
  supplier = await contactOf("owner_a", {});
  supplier2 = await contactOf("owner_a", { businessName: "Square Depot", type: "both" });
  customerOnly = await contactOf("owner_a", {
    type: "customer",
    kind: "individual",
    businessName: "",
    firstName: "Rahim",
  });
  supplierB = await contactOf("owner_b", {});
  const productOf = (who: string, name: string, unitId: string) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId,
      purchasePrice: "1.00",
      sellingPrice: "1.50",
      packs: [],
      barcodes: [],
    });
  napa = await productOf("owner_a", "Napa", tablet);
  seclo = await productOf("owner_a", "Seclo", tablet);
  await productOf("owner_b", "Napa B", tabletB);
});

const ctxOf = async (who: string) =>
  (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;

afterAll(async () => {
  await sql.end();
});

describe("purchase returns (M04.04)", () => {
  it("default roles: Manager may return purchases, Cashier may not", async () => {
    const perms = async (name: string) =>
      (
        await db
          .select({ p: rolePermission.permission })
          .from(rolePermission)
          .innerJoin(role, eq(role.id, rolePermission.roleId))
          .where(eq(role.name, name))
      ).map((r) => r.p);
    expect(await perms("Manager")).toContain("purchases.return");
    expect(await perms("Cashier")).not.toContain("purchases.return");
  });

  it("refuses the signed-out, the unpermitted and a missing request key", async () => {
    const p = await bought();
    const before = await counts();
    expect((await send(undefined, returnBody(p, [1]))).status).toBe(401);
    for (const who of ["viewer_a", "buyer_a", "payer_a1", "cashier_a"]) {
      expect((await send(who, returnBody(p, [1]))).status, who).toBe(403);
    }
    const noKey = await postReturn(
      req("POST", "/api/v1/purchase-returns", { who: "owner_a", body: returnBody(p, [1]) }),
      noParams,
    );
    expect(noKey.status).toBe(422);
    // Reading needs purchases.view.
    expect((await returnableOf("viewer_a", p.id)).lines[0]).toMatchObject({
      quantity: 10,
      returned: 0,
      inStock: 10,
      returnable: 10,
      net: 1000,
    });
    for (const path of [`/api/v1/purchases/${p.id}/returnable`, "/api/v1/purchase-returns"]) {
      const handler = path.endsWith("returnable") ? getReturnable : listReturns;
      const res = await handler(req("GET", path, { who: "cashier_a" }), idParams(p.id));
      expect(res.status, path).toBe(403);
    }
    expect(await counts()).toEqual(before);
  });

  it("names every invalid field and saves nothing", async () => {
    const p = await bought();
    const other = await bought();
    const ordered = await bought({ status: "ordered" });
    const old = await bought({ purchaseDate: daysAgo(5) });
    const before = await counts();
    const paths = async (body: unknown) =>
      (await issues(await send("owner_a", body))).map((d) => d.path).sort();
    expect(
      await paths({
        purchaseId: "nope",
        returnDate: "2026-02-30",
        note: "x".repeat(501),
        lines: [],
      }),
    ).toEqual(["lines", "note", "purchaseId", "returnDate"]);
    for (const q of ["0", "-1", "1.5", "abc", ""]) {
      expect(await paths(returnBody(p, [q])), q).toEqual(["lines.0.quantity"]);
    }
    const twice = returnBody(p, [1]);
    expect(await paths({ ...twice, lines: [...twice.lines, ...twice.lines] })).toEqual([
      "lines.1.purchaseLineId",
    ]);
    // A line of another purchase, a purchase that does not exist.
    expect(await paths({ ...returnBody(p, [1]), lines: returnBody(other, [1]).lines })).toEqual([
      "lines.0.purchaseLineId",
    ]);
    expect(await paths({ ...returnBody(p, [1]), purchaseId: crypto.randomUUID() })).toEqual([
      "purchaseId",
    ]);
    expect(await paths(returnBody(p, [1], { returnDate: "2999-01-01" }))).toEqual(["returnDate"]);
    const early = await send("owner_a", returnBody(old, [1], { returnDate: daysAgo(6) }));
    expect(await issues(early)).toEqual([
      { path: "returnDate", message: "The return date cannot be before the purchase date" },
    ]);
    const more = await send("owner_a", returnBody(p, [11]));
    expect(await issues(more)).toEqual([
      { path: "lines.0.quantity", message: "Only 10 Tab of this line can still be returned" },
    ]);
    const notYet = await send("owner_a", returnBody(ordered, [1]));
    expect(notYet.status).toBe(409);
    expect((await errOf(notYet)).error.code).toBe("PURCHASE_NOT_RECEIVED");
    const readOrdered = await getReturnable(
      req("GET", `/api/v1/purchases/${ordered.id}/returnable`, { who: "owner_a" }),
      idParams(ordered.id),
    );
    expect(readOrdered.status).toBe(409);
    expect(await counts()).toEqual(before);
  });

  it("returns part of a purchase: stock leaves its batches, the supplier owes the exact value", async () => {
    // 3 Napa at ৳34.00 and 7 Seclo at ৳14.29, ৳2.00 off the invoice.
    const p = await bought({
      purchaseDate: daysAgo(2),
      discount: { type: "fixed", value: "2.00" },
      lines: [
        pline({ quantity: "3", unitCost: "34.00", lotNumber: "N-1" }),
        pline({ productId: seclo, quantity: "7", unitCost: "14.29", lotNumber: "S-1" }),
      ],
    });
    expect(p.total).toBe(10200 + 10003 - 200);
    const start = await returnableOf("owner_a", p.id);
    const [a, b] = start.lines as [ReturnableLine, ReturnableLine];
    expect(a.net + b.net).toBe(p.total);
    const napaBefore = (await stockOf(napa)).total;
    const moves = (await counts()).m;

    const first = await returned(
      p,
      [1, 2],
      { returnDate: daysAgo(1), note: " Damaged in transit " },
      "manager_a",
    );
    expect(first.referenceNo).toMatch(new RegExp(`^PR${YEAR}/\\d{4}$`));
    const amountA1 = returnAmount(a.net, 3, 0, 1);
    const amountB1 = returnAmount(b.net, 7, 0, 2);
    expect(first.total).toBe(amountA1 + amountB1);
    const v = await view("viewer_a", first.id);
    expect(v).toMatchObject({
      referenceNo: first.referenceNo,
      returnDate: daysAgo(1),
      purchaseId: p.id,
      purchaseReferenceNo: p.referenceNo,
      branchName: "Main",
      supplierName: "Popular Pharma",
      total: first.total,
      settled: 0,
      due: first.total,
      paymentStatus: "due",
      purchaseDue: p.total,
      note: "Damaged in transit",
      addedBy: "manager_a",
      settlements: [],
    });
    expect(v.lines).toEqual([
      expect.objectContaining({ lineNo: 1, productId: napa, quantity: 1, amount: amountA1 }),
      expect.objectContaining({ lineNo: 2, productId: seclo, quantity: 2, amount: amountB1 }),
    ]);
    // Stock: out of exactly the batches the purchase created.
    expect((await stockOf(napa)).total).toBe(napaBefore - 1);
    expect(await batchQty(napa, a.batchId)).toBe(2);
    expect(await batchQty(seclo, b.batchId)).toBe(5);
    const ledger = await db
      .select()
      .from(stockMovement)
      .where(
        and(eq(stockMovement.type, "purchase_return"), eq(stockMovement.note, first.referenceNo)),
      );
    expect(ledger.map((m) => [m.batchId, m.quantity]).sort()).toEqual(
      [
        [a.batchId, -1],
        [b.batchId, -2],
      ].sort(),
    );
    // Each entry leaves at what its batch cost, so the stock value falls by the right amount.
    expect(a.batchUnitCost).toBeGreaterThan(0);
    expect(new Map(ledger.map((m) => [m.batchId, m.unitCost]))).toEqual(
      new Map([
        [a.batchId, a.batchUnitCost],
        [b.batchId, b.batchUnitCost],
      ]),
    );
    expect((await counts()).m).toBe(moves + 2);
    await expectLedgerMatchesBalances();
    // The purchase itself is untouched: what it owes changes only by payments and adjustments.
    const after = (await (
      await getPurchase(req("GET", `/api/v1/purchases/${p.id}`, { who: "owner_a" }), idParams(p.id))
    ).json()) as Purchase;
    expect(after).toMatchObject({ total: p.total, due: p.total });
    const mid = await returnableOf("owner_a", p.id);
    expect(mid.lines.map((l) => [l.returned, l.inStock, l.returnable])).toEqual([
      [1, 2, 2],
      [2, 5, 5],
    ]);
    // Only the stock at the purchase's own location counts, wherever else the batch may lie.
    await sql`insert into stock_balance (organization_id, branch_id, batch_id, product_id, quantity)
              values (${orgA}, ${branches.A2!}, ${a.batchId}, ${napa}, 40)`;
    try {
      expect((await returnableOf("owner_a", p.id)).lines[0]).toMatchObject({
        inStock: 2,
        returnable: 2,
      });
    } finally {
      await sql`delete from stock_balance where branch_id = ${branches.A2!} and batch_id = ${a.batchId}`;
    }
    const [event] = await db.select().from(auditEvent).where(eq(auditEvent.entityId, first.id));
    expect(event).toMatchObject({ action: "purchase_return.created" });
    expect(event!.data).toMatchObject({ referenceNo: first.referenceNo, total: first.total });

    // The rest, in two more steps: every taka of the purchase comes back, not one poisha more.
    const second = await returned(p, [1, 0]);
    const third = await returned(p, [1, 5]);
    expect(first.total + second.total + third.total).toBe(p.total);
    expect(second.total).toBe(returnAmount(a.net, 3, 1, 1));
    const done = await returnableOf("owner_a", p.id);
    expect(done.lines.map((l) => [l.returned, l.inStock, l.returnable])).toEqual([
      [3, 0, 0],
      [7, 0, 0],
    ]);
    const full = await send("owner_a", returnBody(p, [1, 0]));
    expect(await issues(full)).toEqual([
      { path: "lines.0.quantity", message: "This line has been returned in full" },
    ]);
    expect(
      (await returnsOfPurchase(await ctxOf("owner_a"), p.id)).map((r) => r.referenceNo),
    ).toEqual([first.referenceNo, second.referenceNo, third.referenceNo]);
    await expectLedgerMatchesBalances();
  });

  it("splits ৳100.00 over three units as 33.33, 33.34, 33.33", async () => {
    const p = await bought({
      discount: { type: "fixed", value: "2.00" },
      lines: [pline({ quantity: "3", unitCost: "34.00" })],
    });
    expect(p.total).toBe(10000);
    expect((await returned(p, [1])).total).toBe(3333);
    expect((await returned(p, [1])).total).toBe(3334);
    expect((await returned(p, [1])).total).toBe(3333);
  });

  it("never returns what is no longer in stock", async () => {
    const p = await bought();
    await takeOut(p, 0, 7);
    expect((await returnableOf("owner_a", p.id)).lines[0]).toMatchObject({
      quantity: 10,
      returned: 0,
      inStock: 3,
      returnable: 3,
    });
    const res = await send("owner_a", returnBody(p, [4]));
    expect(await issues(res)).toEqual([
      { path: "lines.0.quantity", message: "Only 3 Tab of this batch are in stock" },
    ]);
    await returned(p, [3]);
    const none = await send("owner_a", returnBody(p, [1]));
    expect(await issues(none)).toEqual([
      { path: "lines.0.quantity", message: "Nothing of this batch is in stock" },
    ]);
    expect(await batchQty(napa, p.lines[0]!.batchId)).toBe(0);
    await expectLedgerMatchesBalances();
    // Nothing left on the shelf: the purchase is no longer offered for a return.
    const offered = await purchasesToReturn(await ctxOf("owner_a"), supplier);
    expect(offered.map((x) => x.id)).not.toContain(p.id);
  });

  it("returns once when the same request arrives twice, and never over-returns in a race", async () => {
    const p = await bought();
    const key = newKey();
    const body = returnBody(p, [2]);
    const [x, y] = await Promise.all([send("owner_a", body, key), send("owner_a", body, key)]);
    expect([x.status, y.status].sort()).toEqual([200, 201]);
    expect((await x.json()) as Result).toEqual((await y.json()) as Result);
    expect((await send("owner_a", body, key)).status).toBe(200);
    expect(await batchQty(napa, p.lines[0]!.batchId)).toBe(8);
    const reused = await send("owner_a", returnBody(p, [3]), key);
    expect(reused.status).toBe(409);
    expect((await errOf(reused)).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    // Six returns of 3 at once with 8 left: exactly two fit.
    const results = await Promise.all(
      Array.from({ length: 6 }, () => send("owner_a", returnBody(p, [3]))),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 422, 422, 422, 422]);
    expect(await batchQty(napa, p.lines[0]!.batchId)).toBe(2);
    expect((await returnableOf("owner_a", p.id)).lines[0]).toMatchObject({
      returned: 8,
      returnable: 2,
    });
    const refs = (await list("owner_a", `purchase=${p.id}`)).items.map((r) => r.referenceNo);
    expect(new Set(refs).size).toBe(3);
    await expectLedgerMatchesBalances();
  });

  it("keeps posted returns and their entries unchangeable in the database itself", async () => {
    const p = await bought();
    const r = await returned(p, [2]);
    const s = await settled(r.id, { amount: "1" });
    for (const q of [
      sql`update purchase_return set total = 1 where id = ${r.id}`,
      sql`delete from purchase_return where id = ${r.id}`,
      sql`truncate purchase_return cascade`,
      sql`update purchase_return_line set quantity = 1 where return_id = ${r.id}`,
      sql`delete from purchase_return_line where return_id = ${r.id}`,
      sql`update purchase_return_settlement set amount = 5 where id = ${s.id}`,
      sql`delete from purchase_return_settlement where id = ${s.id}`,
      sql`truncate purchase_return_settlement`,
    ]) {
      await expect(q).rejects.toThrow(/append-only/);
    }
    // A line slipped into a posted return would no longer add up to its total. The check runs
    // when the transaction commits.
    const stray = (await bought()).lines[0]!.id;
    await expect(
      db.transaction((tx) =>
        tx.insert(purchaseReturnLine).values({
          organizationId: orgA,
          returnId: r.id,
          lineNo: 2,
          purchaseLineId: stray,
          productId: napa,
          batchId: p.lines[0]!.batchId,
          quantity: 1,
          amount: 100,
        }),
      ),
    ).rejects.toThrow(/does not equal its lines/);
    const [kept] =
      await sql`select count(*)::int as n from purchase_return_line where return_id = ${r.id}`;
    expect(kept!.n).toBe(1);
    const row = {
      organizationId: orgA,
      returnId: r.id,
      method: "cash" as const,
      paidOn: TODAY,
    };
    await expect(
      db.insert(purchaseReturnSettlement).values({ ...row, amount: 0 }),
    ).rejects.toThrow();
    await expect(
      db.insert(purchaseReturnSettlement).values({ ...row, amount: -5 }),
    ).rejects.toThrow();
    await expect(
      db.insert(purchaseReturnSettlement).values({ ...row, amount: 5, reversesId: s.id }),
    ).rejects.toThrow();
    // An adjustment must point at its payment row; a refund must not.
    await expect(
      db.insert(purchaseReturnSettlement).values({ ...row, method: "return_credit", amount: 5 }),
    ).rejects.toThrow();
    await expect(
      db.insert(purchaseReturn).values({
        organizationId: orgA,
        branchId: branches.B1!,
        supplierId: supplier,
        purchaseId: p.id,
        referenceNo: "PR-BAD",
        returnDate: TODAY,
        total: 0,
      }),
    ).rejects.toThrow();
    expect(await view("owner_a", r.id)).toMatchObject({ total: 200, settled: 100, due: 100 });
  });

  it("records refunds from the supplier: partial, then settled, never more than is due", async () => {
    const p = await bought({ purchaseDate: daysAgo(3) });
    const r = await returned(p, [4], { returnDate: daysAgo(2) });
    expect(r.total).toBe(400);
    for (const who of ["viewer_a", "buyer_a", "returner_a1", "cashier_a"]) {
      expect((await settle(who, r.id, settleBody())).status, who).toBe(403);
    }
    expect((await settle(undefined, r.id, settleBody())).status).toBe(401);
    const paths = async (over: Record<string, unknown>) =>
      (await issues(await settle("owner_a", r.id, settleBody(over)))).map((d) => d.path).sort();
    for (const amount of ["0", "-1", "1.234", "", "abc"]) {
      expect(await paths({ amount }), amount).toEqual(["amount"]);
    }
    expect(await paths({ kind: "gift" })).toEqual(["kind"]);
    expect(await paths({ method: undefined })).toEqual(["method"]);
    expect(await paths({ method: "return_credit" })).toEqual(["method"]);
    expect(await paths({ paidOn: "2999-01-01" })).toEqual(["paidOn"]);
    expect(await paths({ paidOn: daysAgo(3) })).toEqual(["paidOn"]);
    const over = await settle("owner_a", r.id, settleBody({ amount: "4.01" }));
    expect(await issues(over)).toEqual([
      { path: "amount", message: "Only ৳4.00 is due on this return" },
    ]);
    expect((await view("owner_a", r.id)).settlements).toEqual([]);

    const key = newKey();
    const body = settleBody({
      amount: "1.50",
      method: "bkash",
      reference: " TX-1 ",
      paidOn: daysAgo(1),
    });
    const res = await settle("payer_a1", r.id, body, key);
    expect(res.status, await res.clone().text()).toBe(201);
    const first = (await res.json()) as SettleResult;
    expect(first).toMatchObject({ returnId: r.id, amount: 150, due: 250 });
    const replay = await settle("payer_a1", r.id, body, key);
    expect(replay.status).toBe(200);
    expect((await replay.json()) as SettleResult).toEqual(first);
    const mid = await view("owner_a", r.id);
    expect(mid).toMatchObject({ settled: 150, due: 250, paymentStatus: "partial" });
    expect(mid.settlements).toEqual([
      expect.objectContaining({
        id: first.id,
        amount: 150,
        method: "bkash",
        reference: "TX-1",
        paidOn: daysAgo(1),
        reversesId: null,
        reversed: false,
      }),
    ]);
    // A refund is the supplier's money coming back: the purchase's own payments do not move.
    expect(await paymentsOf(p.id)).toMatchObject({ paid: 0, due: 1000, payments: [] });
    expect((await settled(r.id, { amount: "2.50" })).due).toBe(0);
    expect(await view("owner_a", r.id)).toMatchObject({ due: 0, paymentStatus: "paid" });
    const more = await settle("owner_a", r.id, settleBody({ amount: "0.01" }));
    expect((await issues(more))[0]!.message).toBe("This return is already settled");
  });

  it("adjusts a return against what the purchase owes, on both sides or not at all", async () => {
    const p = await bought();
    const r = await returned(p, [6]);
    expect(r.total).toBe(600);
    // The purchase owes ৳10.00; pay ৳7.00 so that only ৳3.00 is left to adjust.
    const pay = await postPayment(
      req("POST", `/api/v1/purchases/${p.id}/payments`, {
        who: "owner_a",
        key: newKey(),
        body: { amount: "7", method: "cash", paidOn: TODAY },
      }),
      idParams(p.id),
    );
    expect(pay.status).toBe(201);
    expect((await view("owner_a", r.id)).purchaseDue).toBe(300);
    const before = await counts();
    const tooMuch = await settle(
      "owner_a",
      r.id,
      settleBody({ kind: "adjustment", amount: "3.01" }),
    );
    expect(await issues(tooMuch)).toEqual([
      { path: "amount", message: `Only ৳3.00 is due on purchase ${p.referenceNo}` },
    ]);
    expect(await counts()).toEqual(before);
    expect((await paymentsOf(p.id)).payments).toHaveLength(1);

    // An adjustment needs no method; one that is sent is ignored.
    const adj = await settled(r.id, {
      kind: "adjustment",
      amount: "3",
      method: undefined,
      note: "Set off",
    });
    expect(adj.due).toBe(300);
    const pays = await paymentsOf(p.id);
    expect(pays).toMatchObject({ paid: 1000, due: 0, paymentStatus: "paid" });
    const credit = pays.payments.find((x) => x.method === "return_credit")!;
    expect(credit).toMatchObject({ amount: 300, reference: r.referenceNo });
    const v = await view("owner_a", r.id);
    expect(v).toMatchObject({ settled: 300, due: 300, paymentStatus: "partial", purchaseDue: 0 });
    expect(v.settlements[0]).toMatchObject({
      amount: 300,
      method: "return_credit",
      reference: p.referenceNo,
      note: "Set off",
    });
    const nothing = await settle("owner_a", r.id, settleBody({ kind: "adjustment", amount: "1" }));
    expect((await issues(nothing))[0]!.message).toBe(
      `Nothing is due on purchase ${p.referenceNo}; record a refund instead`,
    );
    // The credit on the purchase can only be undone from the return, so both sides stay equal.
    const direct = await postReverse(
      req("POST", `/api/v1/supplier-payments/${credit.id}/reverse`, {
        who: "owner_a",
        body: { reason: "Trying the wrong door" },
      }),
      idParams(credit.id),
    );
    expect(direct.status).toBe(409);
    expect((await errOf(direct)).error.code).toBe("RETURN_CREDIT");
    expect((await paymentsOf(p.id)).payments).toHaveLength(2);

    const [x, y] = await Promise.all([
      reverse("owner_a", adj.id, "Wrong purchase"),
      reverse("owner_a", adj.id, "Wrong purchase"),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const back = await paymentsOf(p.id);
    expect(back).toMatchObject({ paid: 700, due: 300, paymentStatus: "partial" });
    expect(back.payments.map((x) => [x.method, x.amount])).toEqual([
      ["cash", 700],
      ["return_credit", 300],
      ["return_credit", -300],
    ]);
    const end = await view("owner_a", r.id);
    expect(end).toMatchObject({ settled: 0, due: 600, paymentStatus: "due", purchaseDue: 300 });
    expect(end.settlements.map((s) => [s.amount, s.reversed, s.note])).toEqual([
      [300, true, "Set off"],
      [-300, false, "Wrong purchase"],
    ]);
    const links = await db
      .select({ id: purchaseReturnSettlement.supplierPaymentId })
      .from(purchaseReturnSettlement)
      .where(eq(purchaseReturnSettlement.returnId, r.id));
    expect(new Set(links.map((l) => l.id)).size).toBe(2);
    expect(links.every((l) => l.id !== null)).toBe(true);
  });

  it("reverses a refund once, with a reason", async () => {
    const p = await bought();
    const r = await returned(p, [5]);
    const s = await settled(r.id, { amount: "5", method: "cheque", reference: "CHQ-9" });
    for (const reason of ["", "no", "x".repeat(301), null]) {
      expect((await issues(await reverse("owner_a", s.id, reason))).map((d) => d.path)).toEqual([
        "reason",
      ]);
    }
    expect((await reverse("viewer_a", s.id)).status).toBe(403);
    expect((await reverse("owner_a", crypto.randomUUID())).status).toBe(404);
    expect((await reverse("owner_a", "nope")).status).toBe(404);
    const ok = await reverse("manager_a", s.id, "Cheque bounced");
    expect(ok.status, await ok.clone().text()).toBe(201);
    const result = (await ok.json()) as SettleResult;
    expect(result).toMatchObject({ returnId: r.id, amount: -500, due: 500 });
    const again = await reverse("owner_a", s.id);
    expect(again.status).toBe(409);
    expect((await errOf(again)).error.code).toBe("ALREADY_REVERSED");
    const ofReversal = await reverse("owner_a", result.id);
    expect(ofReversal.status).toBe(409);
    expect((await errOf(ofReversal)).error.code).toBe("NOT_REVERSIBLE");
    const v = await view("owner_a", r.id);
    expect(v).toMatchObject({ settled: 0, due: 500, paymentStatus: "due" });
    expect(v.settlements).toHaveLength(2);
    expect(v.settlements[1]).toMatchObject({
      amount: -500,
      method: "cheque",
      reference: "CHQ-9",
      note: "Cheque bounced",
      reversesId: s.id,
    });
    const events = await db.select().from(auditEvent).where(eq(auditEvent.entityId, r.id));
    expect(events.map((e) => e.action).sort()).toEqual([
      "purchase_return.created",
      "purchase_return.settled",
      "purchase_return.settlement_reversed",
    ]);
  });

  it("keeps organizations and branches apart", async () => {
    const a2 = await bought({ branchId: branches.A2 });
    const r = await returned(a2, [1]);
    const s = await settled(r.id, { amount: "0.50" });
    for (const who of ["owner_b", "payer_a1"]) {
      const read = await getReturn(
        req("GET", `/api/v1/purchase-returns/${r.id}`, { who }),
        idParams(r.id),
      );
      expect(read.status, who).toBe(404);
      expect((await settle(who, r.id, settleBody({ amount: "0.10" }))).status, who).toBe(404);
      expect((await reverse(who, s.id)).status, who).toBe(404);
      const able = await getReturnable(
        req("GET", `/api/v1/purchases/${a2.id}/returnable`, { who }),
        idParams(a2.id),
      );
      expect(able.status, who).toBe(404);
      expect((await list(who)).items.map((x) => x.id)).not.toContain(r.id);
    }
    // Someone who works only at A1 cannot return an A2 purchase either.
    const res = await send("returner_a1", returnBody(a2, [1]));
    expect((await issues(res)).map((d) => d.path)).toEqual(["purchaseId"]);
    const a1 = await bought();
    expect((await send("returner_a1", returnBody(a1, [1]))).status).toBe(201);
    expect(await view("owner_a", r.id)).toMatchObject({ settled: 50, due: 50 });
    expect(await batchQty(napa, a2.lines[0]!.batchId)).toBe(9);
  });

  it("lists returns with filters, search, sort and totals; exports the same rows", async () => {
    const p = await bought({ supplierId: supplier2, purchaseDate: daysAgo(9) });
    const due = await returned(p, [1], { returnDate: daysAgo(8) });
    const partial = await returned(p, [2], { returnDate: daysAgo(7), note: "Broken seal" });
    const paid = await returned(p, [3], { returnDate: daysAgo(6) });
    await settled(partial.id, { amount: "0.75", paidOn: daysAgo(1) });
    await settled(paid.id, { amount: "3" });

    const all = await list("owner_a");
    expect(all.total).toBe(all.items.length);
    expect(all.grandTotal).toBe(all.items.reduce((n, r) => n + r.total, 0));
    expect(all.dueTotal).toBe(all.items.reduce((n, r) => n + r.due, 0));
    for (const r of all.items) expect(r.due).toBe(r.total - r.settled);
    const mine = await list("owner_a", `supplier=${supplier2}&sort=date&dir=asc`);
    expect(mine.items.map((r) => [r.referenceNo, r.paymentStatus, r.total, r.due])).toEqual([
      [due.referenceNo, "due", 100, 100],
      [partial.referenceNo, "partial", 200, 125],
      [paid.referenceNo, "paid", 300, 0],
    ]);
    expect(mine).toMatchObject({ total: 3, grandTotal: 600, dueTotal: 225 });
    const by = async (qs: string) =>
      (await list("owner_a", `supplier=${supplier2}&sort=date&dir=asc&${qs}`)).items.map(
        (r) => r.referenceNo,
      );
    expect(await by("payment=due")).toEqual([due.referenceNo]);
    expect(await by("payment=partial")).toEqual([partial.referenceNo]);
    expect(await by("payment=paid")).toEqual([paid.referenceNo]);
    expect(await by("payment=unpaid")).toEqual([due.referenceNo, partial.referenceNo]);
    expect(await by(`purchase=${p.id}`)).toHaveLength(3);
    expect(await by(`purchase=${crypto.randomUUID()}`)).toEqual([]);
    expect(await by(`branch=${branches.A2}`)).toEqual([]);
    expect(await by(`branch=${branches.A1}`)).toHaveLength(3);
    expect(await by(`from=${daysAgo(7)}&to=${daysAgo(7)}`)).toEqual([partial.referenceNo]);
    expect(await by(`from=${formatDisplayDate(daysAgo(6))}`)).toEqual([paid.referenceNo]);
    expect(await by("q=broken")).toEqual([partial.referenceNo]);
    expect(await by(`q=${encodeURIComponent(p.referenceNo)}`)).toHaveLength(3);
    expect(await by(`q=${encodeURIComponent(paid.referenceNo.toLowerCase())}`)).toEqual([
      paid.referenceNo,
    ]);
    expect(await by("q=100%25")).toEqual([]);
    expect(await by("sort=due&dir=desc")).toEqual([
      partial.referenceNo,
      due.referenceNo,
      paid.referenceNo,
    ]);
    expect(await by("sort=total&dir=desc&pageSize=10")).toEqual([
      paid.referenceNo,
      partial.referenceNo,
      due.referenceNo,
    ]);
    for (const bad of ["payment=maybe", "from=31-02-2026", "branch=x"]) {
      const res = await listReturns(
        req("GET", `/api/v1/purchase-returns?${bad}`, { who: "owner_a" }),
        noParams,
      );
      expect(res.status, bad).toBe(422);
    }
    // What the supplier still owes for returns, per branch scope.
    expect(await supplierReturnDue(await ctxOf("owner_a"), supplier2)).toBe(225);
    expect(await supplierReturnDue(await ctxOf("owner_a"), customerOnly)).toBe(0);
    expect(await supplierReturnDue(await ctxOf("owner_b"), supplierB)).toBe(0);
    const offered = await purchasesToReturn(await ctxOf("owner_a"), supplier2);
    expect(offered.map((x) => x.id)).toEqual([p.id]);

    const csv = await exportReturns(
      req("GET", `/api/v1/purchase-returns/export?supplier=${supplier2}&payment=partial`, {
        who: "viewer_a",
      }),
      noParams,
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toContain(`purchase-returns-${TODAY}.csv`);
    const rows = (await csv.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(rows).toEqual([
      "Date,Reference No,Parent Purchase,Location,Supplier,Payment Status,Grand Total,Payment Due,Added By,Added On",
      `${formatDisplayDate(daysAgo(7))},${partial.referenceNo},${p.referenceNo},Main,Square Depot,Partial,2.00,1.25,owner_a,${formatDisplayDate(TODAY)}`,
    ]);
    const denied = await exportReturns(
      req("GET", "/api/v1/purchase-returns/export", { who: "cashier_a" }),
      noParams,
    );
    expect(denied.status).toBe(403);
  });
});
