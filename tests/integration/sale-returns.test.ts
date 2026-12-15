import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getCurrent } from "@/app/api/v1/registers/current/route";
import { GET as getReturnRoute } from "@/app/api/v1/sale-returns/[id]/route";
import {
  GET as getFormRoute,
  POST as postReturnRoute,
} from "@/app/api/v1/sales/[id]/returns/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { postSaleReturn } from "@/server/domain/sale-returns";
import type { SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

// D94-D98: sale returns, refunds and quarantine.
const { sql, db } = openTestDb();
const PASSWORD = ["Returns", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const products: Record<string, string> = {};
const lots: Record<string, string> = {};
const TODAY = businessDate(new Date());
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
let keySeq = 0;
const newKey = () => `ret-test-key-${String(++keySeq).padStart(6, "0")}`;
type Problem = {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
};

function req(method: string, path: string, opts: { who?: string; body?: unknown; key?: string }) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (opts.who) headers.cookie = cookies[opts.who]!;
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const sell = (who: string, body: unknown, key = newKey()) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key }), noParams);
const sold = async (who: string, body: unknown, key = newKey()) => {
  const res = await sell(who, body, key);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as { id: string; invoiceNo: string };
};
const problem = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error;
};
const stock = async (productKey: string) =>
  Object.fromEntries(
    (
      await sql<{ lot: string; quantity: number }[]>`
        select b.lot_number lot, sb.quantity from stock_balance sb join batch b on b.id = sb.batch_id
        where sb.product_id = ${products[productKey]!} and sb.branch_id = ${branches.A1!}`
    ).map((r) => [r.lot, r.quantity]),
  );
const count = async (table: string) =>
  Number((await sql.unsafe<{ n: string }[]>(`select count(*) n from ${table}`))[0]!.n);
const line = (productKey: string, quantity: number, over: Record<string, unknown> = {}) => ({
  productId: products[productKey],
  quantity: String(quantity),
  discount: { type: "none", value: "" },
  ...over,
});
const sale = (lines: unknown[], total: string) => ({
  lines,
  discount: { type: "none", value: "" },
  payments: [{ method: "cash", amount: total }],
});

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
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["manager_a", orgA, "Manager"],
    ["manager_a2", orgA, "Manager"],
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
      branchIds: [],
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
  const unitA = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const unitB = await post(postUnit, "owner_b", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  const productOf = (who: string, name: string, unitId: string) =>
    post(postProduct, who, "/api/v1/products", {
      name,
      barcodeType: "c128",
      unitId,
      purchasePrice: "1.00",
      sellingPrice: "10.00",
      packs: [],
      barcodes: [],
    });
  products.f1 = await productOf("owner_a", "Fixture One", unitA);
  products.q = await productOf("owner_a", "Credit Item", unitA);
  products.b = await productOf("owner_b", "Lot B", unitB);
  const open = async (
    who: string,
    productKey: string,
    branchCode: string,
    rows: [quantity: number, lot: string, expiryDate: string | null][],
  ) => {
    const res = await postOpening(
      req("POST", `/api/v1/products/${products[productKey]}/opening-stock`, {
        who,
        key: newKey(),
        body: {
          branchId: branches[branchCode],
          lines: rows.map(([quantity, lotNumber, expiryDate]) => ({
            quantity: String(quantity),
            unitCost: "4.00",
            lotNumber,
            expiryDate,
          })),
        },
      }),
      idParams(products[productKey]!),
    );
    expect(res.status, await res.clone().text()).toBe(201);
  };
  // Fixture 1: A 20 (30 days), B 30 (90 days), X 8 already expired.
  await open("owner_a", "f1", "A1", [
    [20, "A", day(30)],
    [30, "B", day(90)],
    [8, "X", day(-10)],
  ]);
  await open("owner_a", "q", "A1", [[100, "Q", day(60)]]);
  await open("owner_a", "q", "A2", [[10, "Q2", day(60)]]);
  await open("owner_b", "b", "B1", [[10, "BL", day(60)]]);
  for (const r of await sql<{ lot: string; id: string }[]>`select lot_number lot, id from batch`) {
    lots[r.lot] = r.id;
  }
  // The manager may give up to 10 % (fixture 1).
  await sql`update membership set max_discount_bp = 1000 where user_id = (select id from "user" where username = 'manager_a')`;
  for (const who of ["manager_a", "manager_a2", "cashier_a", "owner_b", "owner_a"]) {
    const res = await postOpen(
      req("POST", "/api/v1/registers", {
        who,
        body: {
          branchId: branches[who === "owner_b" ? "B1" : who === "manager_a2" ? "A2" : "A1"],
          openingCash: who === "manager_a" ? "1000" : "0",
        },
      }),
      noParams,
    );
    expect(res.status, await res.clone().text()).toBe(201);
  }
});

afterAll(async () => {
  await sql.end();
});

const form = async (who: string, id: string) => {
  const res = await getFormRoute(req("GET", `/api/v1/sales/${id}/returns`, { who }), idParams(id));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as {
    sale: { due: number; paid: number; returnedTotal: number };
    lots: {
      saleLineId: string;
      batchId: string;
      sold: number;
      returned: number;
      lotNumber: string;
    }[];
  };
};
const giveBack = (who: string, id: string, body: unknown, key = newKey()) =>
  postReturnRoute(req("POST", `/api/v1/sales/${id}/returns`, { who, body, key }), idParams(id));
const held = async (lot: string) =>
  Number(
    (
      await sql<
        { n: string }[]
      >`select coalesce(sum(quantity), 0) n from stock_hold where batch_id = ${lots[lot]!}`
    )[0]!.n,
  );
const expected = async (who: string) =>
  (
    (await (
      await getCurrent(req("GET", "/api/v1/registers/current", { who }), noParams)
    ).json()) as { register: { expectedCash: number; cashRefunds: number } }
  ).register;
const lotOf = (f: Awaited<ReturnType<typeof form>>, lot: string) =>
  f.lots.find((l) => l.lotNumber === lot)!;

describe("fixture 2: return five tablets of lot B (D94-D97)", () => {
  let saleId = "";
  it("sells fixture 1 first: A=0, B=25, X untouched, net ৳225, drawer +৳225", async () => {
    const before = (await expected("manager_a")).expectedCash;
    const r = await sold("manager_a", {
      lines: [line("f1", 25, { discount: { type: "percent", value: "10" } })],
      discount: { type: "none", value: "" },
      payments: [{ method: "cash", amount: "300" }],
    });
    saleId = r.id;
    expect(await stock("f1")).toEqual({ A: 0, B: 25, X: 8 });
    expect((await expected("manager_a")).expectedCash - before).toBe(22_500);
  });

  it("refunds ৳45 in cash, keeps B on the shelf at 25 and holds 5 in quarantine", async () => {
    const f = await form("manager_a", saleId);
    expect(lotOf(f, "A")).toMatchObject({ sold: 20, returned: 0 });
    expect(lotOf(f, "B")).toMatchObject({ sold: 5, returned: 0 });
    const b = lotOf(f, "B");
    const before = (await expected("manager_a")).expectedCash;
    const res = await giveBack("manager_a", saleId, {
      lines: [{ saleLineId: b.saleLineId, batchId: b.batchId, quantity: "5" }],
      refundMethod: "cash",
      note: "Customer brought back an unopened strip",
    });
    expect(res.status, await res.clone().text()).toBe(201);
    const r = (await res.json()) as {
      id: string;
      refNo: string;
      total: number;
      creditAmount: number;
      refundAmount: number;
    };
    expect(r).toMatchObject({ total: 4_500, creditAmount: 0, refundAmount: 4_500 });
    expect(r.refNo).toMatch(/^SR\d{4}\/0001$/);
    expect(await stock("f1")).toEqual({ A: 0, B: 25, X: 8 });
    expect(await held("B")).toBe(5);
    const reg = await expected("manager_a");
    expect(before - reg.expectedCash).toBe(4_500);
    expect(reg.cashRefunds).toBe(4_500);
    const view = (await (
      await getSaleRoute(
        req("GET", `/api/v1/sales/${saleId}`, { who: "manager_a" }),
        idParams(saleId),
      )
    ).json()) as SaleView;
    expect(view.returnedTotal).toBe(4_500);
    expect(view.total - view.returnedTotal).toBe(18_000);
    expect(view.payments.every((p) => p.atSale)).toBe(true);
    const ret = await getReturnRoute(
      req("GET", `/api/v1/sale-returns/${r.id}`, { who: "manager_a" }),
      idParams(r.id),
    );
    expect(ret.status).toBe(200);
    expect(
      ((await ret.json()) as { lines: { lotNumber: string; quantity: number; amount: number }[] })
        .lines,
    ).toEqual([expect.objectContaining({ lotNumber: "B", quantity: 5, amount: 4_500 })]);
    const [audit] = await sql<
      { n: string }[]
    >`select count(*) n from audit_event where action = 'sale.returned' and entity_id = ${r.id}`;
    expect(audit!.n).toBe("1");
  });

  it("refuses returning more than a lot sold, and a second refund of the same units", async () => {
    const f = await form("manager_a", saleId);
    const b = lotOf(f, "B");
    expect(b).toMatchObject({ sold: 5, returned: 5 });
    const counts = async () => [await count("sale_return"), await count("stock_hold")];
    const before = await counts();
    const again = await problem(
      await giveBack("manager_a", saleId, {
        lines: [{ saleLineId: b.saleLineId, batchId: b.batchId, quantity: "1" }],
      }),
      409,
    );
    expect(again.code).toBe("RETURN_TOO_MANY");
    expect(again.details![0]!.message).toMatch(/already been returned/);
    const a = lotOf(f, "A");
    const over = await problem(
      await giveBack("manager_a", saleId, {
        lines: [{ saleLineId: a.saleLineId, batchId: a.batchId, quantity: "21" }],
      }),
      409,
    );
    expect(over.details).toEqual([
      {
        path: "lines.0.quantity",
        message: "Only 20 Tablet of Fixture One (A) can still be returned",
      },
    ]);
    // A lot the line did not sell (X was never allocated).
    const stray = await problem(
      await giveBack("manager_a", saleId, {
        lines: [{ saleLineId: a.saleLineId, batchId: lots.X, quantity: "1" }],
      }),
      422,
    );
    expect(stray.details![0]!.path).toBe("lines.0.batchId");
    expect(await counts()).toEqual(before);
  });

  it("the rest of the sale comes back for exactly what was left: ৳225 in all", async () => {
    const f = await form("manager_a", saleId);
    const a = lotOf(f, "A");
    const parts = ["7", "13"];
    let total = 4_500;
    for (const q of parts) {
      const res = await giveBack("manager_a", saleId, {
        lines: [{ saleLineId: a.saleLineId, batchId: a.batchId, quantity: q }],
      });
      expect(res.status, await res.clone().text()).toBe(201);
      total += ((await res.json()) as { total: number }).total;
    }
    expect(total).toBe(22_500);
    expect(await held("A")).toBe(20);
  });
});

describe("credit sales, permissions and races (D94, D96)", () => {
  it("a credit sale's return lowers its due first, then pays out the rest", async () => {
    const [c] = await sql<{ id: string }[]>`
      insert into contact (organization_id, type, kind, first_name, code, mobile)
      select organization_id, 'customer', 'individual', 'Return Buyer', 'CRB1', '01712345678' from branch where code = 'A1'
      returning id`;
    const r = await sold("manager_a", {
      customerId: c!.id,
      lines: [line("q", 10)],
      discount: { type: "none", value: "" },
      payments: [{ method: "card", amount: "60" }],
    });
    // ৳100 sale, ৳60 paid by card, ৳40 due. Returning 5 (৳50): ৳40 credit, ৳10 refunded.
    const f = await form("manager_a", r.id);
    const q = lotOf(f, "Q");
    const before = (await expected("manager_a")).expectedCash;
    const res = await giveBack("manager_a", r.id, {
      lines: [{ saleLineId: q.saleLineId, batchId: q.batchId, quantity: "5" }],
      refundMethod: "bkash",
      refundReference: "BK123",
    });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await res.json()).toMatchObject({
      total: 5_000,
      creditAmount: 4_000,
      refundAmount: 1_000,
      refundMethod: "bkash",
    });
    expect((await expected("manager_a")).expectedCash).toBe(before);
    const after = await form("manager_a", r.id);
    expect(after.sale.due).toBe(0);
    const view = (await (
      await getSaleRoute(req("GET", `/api/v1/sales/${r.id}`, { who: "manager_a" }), idParams(r.id))
    ).json()) as SaleView;
    const credit = view.payments.find((p) => p.method === "return_credit")!;
    expect(credit).toMatchObject({ amount: 4_000, atSale: false });
    expect(credit.returnRef).toMatch(/^SR/);
  });

  it("an invoice discount is shared over the lines, odd units add up, and a return within the due pays nothing out", async () => {
    const [c] = await sql<{ id: string }[]>`
      insert into contact (organization_id, type, kind, first_name, code, mobile)
      select organization_id, 'customer', 'individual', 'Odd Buyer', 'CRB2', '01712345679' from branch where code = 'A1'
      returning id`;
    // Lines ৳100.02 (3 at ৳33.34) and ৳10.00, less ৳1.00 on the invoice: nets ৳99.11 and ৳9.91.
    const r = await sold("manager_a", {
      customerId: c!.id,
      lines: [line("q", 3, { unitPrice: "33.34" }), line("q", 1)],
      discount: { type: "fixed", value: "1" },
      payments: [{ method: "cash", amount: "50" }],
    });
    const f = await form("manager_a", r.id);
    expect(f.sale.due).toBe(10_902 - 5_000);
    const first = f.lots.find((l) => l.sold === 3)!;
    const one = { saleLineId: first.saleLineId, batchId: first.batchId, quantity: "1" };
    const results: {
      total: number;
      creditAmount: number;
      refundAmount: number;
      refundMethod: string | null;
    }[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await giveBack("manager_a", r.id, { lines: [one], refundMethod: "bkash" });
      expect(res.status, await res.clone().text()).toBe(201);
      results.push(await res.json());
    }
    expect(results.map((x) => x.total)).toEqual([3_304, 3_303, 3_304]);
    expect(results.reduce((a, x) => a + x.total, 0)).toBe(9_911);
    // ৳59.02 due: the first return only lowers it, and no money method is stored for it.
    expect(results[0]).toMatchObject({ creditAmount: 3_304, refundAmount: 0, refundMethod: null });
    expect(results[1]).toMatchObject({
      creditAmount: 2_598,
      refundAmount: 705,
      refundMethod: "bkash",
    });
    expect(results[2]).toMatchObject({
      creditAmount: 0,
      refundAmount: 3_304,
      refundMethod: "bkash",
    });
    const [row] = await sql<{ refund_method: string | null; refund_reference: string | null }[]>`
      select refund_method, refund_reference from sale_return where sale_id = ${r.id} order by ref_no limit 1`;
    expect(row).toEqual({ refund_method: null, refund_reference: null });
    expect((await form("manager_a", r.id)).sale.due).toBe(0);
  });

  it("refuses without the permission, at another location, another business, and writes nothing", async () => {
    const r = await sold("manager_a", {
      lines: [line("q", 2)],
      discount: { type: "none", value: "" },
      payments: [{ method: "cash", amount: "20" }],
    });
    const f = await form("manager_a", r.id);
    const q = lotOf(f, "Q");
    const body = { lines: [{ saleLineId: q.saleLineId, batchId: q.batchId, quantity: "1" }] };
    const before = await count("sale_return");
    expect((await problem(await giveBack("cashier_a", r.id, body), 403)).code).toBe("FORBIDDEN");
    expect((await problem(await giveBack("manager_a2", r.id, body), 409)).code).toBe(
      "RETURN_OTHER_BRANCH",
    );
    expect((await problem(await giveBack("owner_b", r.id, body), 404)).code).toBe("NOT_FOUND");
    const ctx = (await loadStaffContext(new Headers({ cookie: cookies.cashier_a! }), undefined))!;
    await expect(
      postSaleReturn(
        ctx,
        r.id,
        { lines: [{ ...q, quantity: 1 }], refundMethod: "cash", refundReference: null, note: null },
        newKey(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await count("sale_return")).toBe(before);
  });

  it("two returns racing for the last units: one wins; the same key replays; another body is refused", async () => {
    const r = await sold("manager_a", {
      lines: [line("q", 3)],
      discount: { type: "none", value: "" },
      payments: [{ method: "cash", amount: "30" }],
    });
    const q = lotOf(await form("manager_a", r.id), "Q");
    const body = { lines: [{ saleLineId: q.saleLineId, batchId: q.batchId, quantity: "2" }] };
    const [x, y] = await Promise.all([
      giveBack("manager_a", r.id, body),
      giveBack("owner_a", r.id, body),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const lost = (await (x.status === 409 ? x : y).json()) as Problem;
    expect(lost.error.code).toBe("RETURN_TOO_MANY");
    expect(lotOf(await form("manager_a", r.id), "Q").returned).toBe(2);
    const key = newKey();
    const one = { lines: [{ saleLineId: q.saleLineId, batchId: q.batchId, quantity: "1" }] };
    const first = await giveBack("manager_a", r.id, one, key);
    expect(first.status).toBe(201);
    const again = await giveBack("manager_a", r.id, one, key);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { id: string }).id).toBe(
      ((await first.json()) as { id: string }).id,
    );
    expect(
      (await problem(await giveBack("manager_a", r.id, { ...one, note: "other" }, key), 409)).code,
    ).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("two returns at once of one unit each are valued one after the other (৳99.11 over 3 units)", async () => {
    // 3 at ৳33.04 less ৳0.01 on the line: net ৳99.11, which does not split evenly.
    const odd = await sold("manager_a", {
      lines: [line("q", 3, { unitPrice: "33.04", discount: { type: "fixed", value: "0.01" } })],
      discount: { type: "none", value: "" },
      payments: [{ method: "cash", amount: "99.11" }],
    });
    const o = lotOf(await form("manager_a", odd.id), "Q");
    const unit = { lines: [{ saleLineId: o.saleLineId, batchId: o.batchId, quantity: "1" }] };
    const [x, y] = await Promise.all([
      giveBack("manager_a", odd.id, unit),
      giveBack("owner_a", odd.id, unit),
    ]);
    expect([x.status, y.status]).toEqual([201, 201]);
    const totals = [
      ((await x.json()) as { total: number }).total,
      ((await y.json()) as { total: number }).total,
    ];
    // round(9911 / 3) = 3304, then round(9911 × 2 / 3) − 3304 = 3303: never 3304 twice.
    expect(totals.sort()).toEqual([3_303, 3_304]);
  });

  it("the database refuses an over-return, a stray credit and changes to a return", async () => {
    const [ret] = await sql<
      { id: string; sale_id: string }[]
    >`select id, sale_id from sale_return order by created_at limit 1`;
    await expect(sql`update sale_return set note = 'x' where id = ${ret!.id}`).rejects.toThrow();
    await expect(
      sql.begin(async (tx) => {
        await tx`insert into sale_return_line (organization_id, sale_return_id, sale_id, sale_line_id, product_id, batch_id, quantity, amount)
          select organization_id, sale_return_id, sale_id, sale_line_id, product_id, batch_id, 1000, 0 from sale_return_line where sale_return_id = ${ret!.id} limit 1`;
      }),
    ).rejects.toThrow(/sale_return_not_over|beyond/);
    await expect(
      sql.begin(async (tx) => {
        await tx`insert into stock_hold (organization_id, branch_id, product_id, batch_id, type, quantity, business_date, actor_user_id)
          select organization_id, branch_id, product_id, batch_id, 'write_off', -1000, current_date, actor_user_id from stock_hold limit 1`;
      }),
    ).rejects.toThrow(/stock_hold_not_negative|below zero/);
  });
});
