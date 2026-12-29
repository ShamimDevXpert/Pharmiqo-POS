import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as balanceExport } from "@/app/api/v1/accounts/customers/export/route";
import { GET as customerLedger } from "@/app/api/v1/accounts/customers/[id]/ledger/route";
import { GET as customerList } from "@/app/api/v1/accounts/customers/route";
import { POST as reverseOpening } from "@/app/api/v1/accounts/opening-balances/[id]/reverse/route";
import { GET as exportOpenings } from "@/app/api/v1/accounts/opening-balances/export/route";
import {
  GET as listOpenings,
  POST as addOpening,
} from "@/app/api/v1/accounts/opening-balances/route";
import { GET as overview } from "@/app/api/v1/accounts/route";
import { GET as supplierLedger } from "@/app/api/v1/accounts/suppliers/[id]/ledger/route";
import { GET as supplierList } from "@/app/api/v1/accounts/suppliers/route";
import { POST as refundRoute } from "@/app/api/v1/contacts/[id]/advance-refunds/route";
import { POST as paySupplierRoute } from "@/app/api/v1/contacts/[id]/supplier-payments/route";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as receiveRoute } from "@/app/api/v1/customer-payments/route";
import { POST as postStockRoute } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { POST as postPurchaseReturn } from "@/app/api/v1/purchase-returns/route";
import { POST as payPurchaseRoute } from "@/app/api/v1/purchases/[id]/payments/route";
import { GET as getPurchase } from "@/app/api/v1/purchases/[id]/route";
import { POST as postPurchase } from "@/app/api/v1/purchases/route";
import { POST as closeRoute } from "@/app/api/v1/registers/[id]/close/route";
import { GET as getCurrent } from "@/app/api/v1/registers/current/route";
import { GET as exportRegisters } from "@/app/api/v1/registers/export/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as exportSaleReturns } from "@/app/api/v1/sale-returns/export/route";
import { GET as listSaleReturns } from "@/app/api/v1/sale-returns/route";
import { GET as saleForm, POST as postSaleReturn } from "@/app/api/v1/sales/[id]/returns/route";
import { POST as postSale } from "@/app/api/v1/sales/route";
import { GET as exportHeld } from "@/app/api/v1/stock/quarantine/export/route";
import { GET as listHeld, POST as resolveHeld } from "@/app/api/v1/stock/quarantine/route";
import { POST as reversePaymentRoute } from "@/app/api/v1/supplier-payments/[id]/reverse/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import type { Ledger } from "@/server/domain/accounts";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch } from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { registerPayments } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

// D108-D113: held medicine, opening balances, advance refunds, drawer payments and ledgers.
const { sql, db } = openTestDb();
const PASSWORD = ["Accounts", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const TODAY = businessDate(new Date());
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
let seq = 0;
const newKey = () => `acc-test-key-${String(++seq).padStart(6, "0")}`;
let orgA = "";
let unit = "";
let napa = "";
const lots: Record<string, string> = {};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- response bodies of many routes
type Json = any;
type Route = (r: Request, p: { params: Promise<never> }) => Promise<Response>;
async function call(
  route: unknown,
  who: string | null,
  opts: { id?: string; query?: string; body?: unknown; key?: string | null } = {},
): Promise<{ status: number; body: Json; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json", origin: ORIGIN };
  if (who) headers.cookie = cookies[who]!;
  if (opts.body !== undefined && opts.key !== null)
    headers["idempotency-key"] = opts.key ?? newKey();
  const res = await (route as Route)(
    new Request(`${ORIGIN}/api/v1/x${opts.query ?? ""}`, {
      method: opts.body === undefined ? "GET" : "POST",
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
    (opts.id ? idParams(opts.id) : noParams) as { params: Promise<never> },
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
async function ok(route: unknown, who: string, opts: Parameters<typeof call>[2] = {}) {
  const r = await call(route, who, opts);
  expect([200, 201], r.text).toContain(r.status);
  return r.body;
}
async function refused(status: number, code: string, ...args: Parameters<typeof call>) {
  const r = await call(...args);
  expect(r.status, r.text).toBe(status);
  expect(r.body.error.code).toBe(code);
  return r.body.error as { message: string; details?: { path: string; message: string }[] };
}

const contactOf = async (type: string, firstName: string, over = {}, who = "owner_a") =>
  (
    await ok(postContact, who, {
      body: {
        type,
        kind: "individual",
        firstName,
        mobile: `017${String(10_000_000 + ++seq)}`,
        ...over,
      },
    })
  ).id as string;
const opening = (contactId: string, side: string, amount: string, over = {}) => ({
  body: { side, contactId, branchId: branches.A1, amount, balanceDate: TODAY, note: "", ...over },
});
const sale = (
  customerId: string | undefined,
  quantity: number,
  paid: string | null,
  who = "cashier_a",
) =>
  ok(postSale, who, {
    body: {
      ...(customerId ? { customerId } : {}),
      lines: [
        { productId: napa, quantity: String(quantity), discount: { type: "none", value: "" } },
      ],
      discount: { type: "none", value: "" },
      payments: paid ? [{ method: "cash", amount: paid }] : [],
    },
  });
const receive = (customerId: string, amount: string, who = "cashier_a") =>
  call(receiveRoute, who, {
    body: { customerId, amount, method: "cash", reference: "", note: "" },
  });
const buy = async (supplierId: string, quantity: number, over = {}) =>
  (
    await ok(postPurchase, "owner_a", {
      body: {
        branchId: branches.A1,
        supplierId,
        referenceNo: "",
        purchaseDate: TODAY,
        status: "received",
        payTermValue: "",
        payTermUnit: "",
        discount: { type: "none", value: "" },
        note: "",
        lines: [
          {
            productId: napa,
            unitId: unit,
            quantity: String(quantity),
            unitCost: "1.00",
            lotNumber: "",
            noExpiry: true,
          },
        ],
        ...over,
      },
    })
  ).id as string;
const payBody = (amount: string, over = {}) => ({
  amount,
  method: "cash",
  paidOn: TODAY,
  reference: "",
  note: "",
  ...over,
});
const drawer = async (who: string) => (await ok(getCurrent, who)).register;
const balanceOf = async (side: "customer" | "supplier", id: string, who = "owner_a") => {
  const list = await ok(side === "customer" ? customerList : supplierList, who, {
    query: "?show=all&pageSize=100",
  });
  return list.items.find((r: { id: string }) => r.id === id) as { due: number; credit: number };
};
const ledgerOf = (side: "customer" | "supplier", id: string, query = "", who = "owner_a") =>
  ok(side === "customer" ? customerLedger : supplierLedger, who, { id, query }) as Promise<Ledger>;
/** D113: the ledger's closing balance is the due less the credit of the list. */
async function agrees(side: "customer" | "supplier", id: string) {
  const [b, l] = [await balanceOf(side, id), await ledgerOf(side, id)];
  expect(l.closing).toBe(b.due - b.credit);
  expect(l.broughtForward + l.added - l.taken).toBe(l.closing);
  return { ...b, ledger: l };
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
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["manager_a2", orgA, "Manager", "A2"],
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
        purchasePrice: "1.00",
        sellingPrice: "10.00",
        packs: [],
        barcodes: [],
      },
    })
  ).id;
  for (const [code, lotNumber, quantity] of [
    ["A1", "L1", "500"],
    ["A2", "L2", "100"],
  ] as const) {
    await ok(postStockRoute, "owner_a", {
      id: napa,
      body: {
        branchId: branches[code],
        lines: [{ quantity, unitCost: "4.00", lotNumber, expiryDate: day(60) }],
      },
    });
  }
  for (const r of await sql<{ lot: string; id: string }[]>`select lot_number lot, id from batch`) {
    lots[r.lot] = r.id;
  }
  for (const [who, code, openingCash] of [
    ["owner_a", "A1", "100"],
    ["manager_a", "A1", "0"],
    ["manager_a2", "A2", "0"],
    ["cashier_a", "A1", "0"],
  ] as const) {
    await ok(postOpen, who, { body: { branchId: branches[code], openingCash } });
  }
});
afterAll(async () => {
  await sql.end();
});

describe("opening balances (D110)", () => {
  it("adds one, counts it as due everywhere and numbers it", async () => {
    const c = await contactOf("customer", "Opening One");
    const r = await ok(
      addOpening,
      "manager_a",
      opening(c, "customer_due", "500.50", { balanceDate: "01-12-2026" }),
    );
    expect(r).toMatchObject({ amount: 50_050 });
    expect(r.refNo).toMatch(/^OB\d{4}\/\d{4}$/);
    const b = await agrees("customer", c);
    expect(b).toMatchObject({ due: 50_050, credit: 0 });
    expect(b.ledger.rows).toMatchObject([
      { kind: "opening", date: "2026-12-01", refNo: r.refNo, amount: 50_050, balance: 50_050 },
    ]);
    const [log] = await sql`select action, branch_id from audit_event where entity_id = ${r.id}`;
    expect(log).toMatchObject({ action: "opening_balance.added", branch_id: branches.A1 });
  });

  it("the same request twice adds it once; a second one at the location is refused", async () => {
    const c = await contactOf("customer", "Opening Two");
    const key = newKey();
    const a = await call(addOpening, "owner_a", { ...opening(c, "customer_due", "10"), key });
    const b = await call(addOpening, "owner_a", { ...opening(c, "customer_due", "10"), key });
    expect([a.status, b.status]).toEqual([201, 200]);
    expect(b.body.id).toBe(a.body.id);
    await refused(409, "OPENING_EXISTS", addOpening, "owner_a", opening(c, "customer_due", "5"));
    await ok(addOpening, "owner_a", opening(c, "customer_due", "5", { branchId: branches.A2 }));
    expect((await balanceOf("customer", c)).due).toBe(1_500);
  });

  it("two people at once add only one", async () => {
    const c = await contactOf("supplier", "Race Supplier");
    const res = await Promise.all(
      ["owner_a", "manager_a"].map((who) =>
        call(addOpening, who, opening(c, "supplier_due", "70")),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await balanceOf("supplier", c)).due).toBe(7_000);
  });

  it("checks the contact, side, date, amount, location and key", async () => {
    const c = await contactOf("customer", "Checks");
    const s = await contactOf("supplier", "Checks Supplier");
    const b = await contactOf("customer", "Foreign", {}, "owner_b");
    const [walkIn] = await sql<{ id: string }[]>`
      select id from contact where organization_id = ${orgA} and is_default`;
    const cases: [object, string][] = [
      [opening(c, "supplier_due", "5"), "contactId"],
      [opening(s, "customer_due", "5"), "contactId"],
      [opening(b, "customer_due", "5"), "contactId"],
      [opening(walkIn!.id, "customer_due", "5"), "contactId"],
      [opening(c, "customer_due", "0"), "amount"],
      [opening(c, "customer_due", "-4"), "amount"],
      [opening(c, "customer_due", "5", { balanceDate: day(1) }), "balanceDate"],
      [opening(c, "customer_due", "5", { balanceDate: "31-02-2026" }), "balanceDate"],
      [opening(c, "customer_due", "5", { balanceDate: "" }), "balanceDate"],
      [opening(c, "customer_due", "5", { branchId: branches.B1 }), "branchId"],
    ];
    for (const [body, path] of cases) {
      const e = await refused(422, "VALIDATION", addOpening, "owner_a", body);
      expect(e.details?.map((d) => d.path)).toContain(path);
    }
    const e = await refused(
      422,
      "VALIDATION",
      addOpening,
      "manager_a2",
      opening(c, "customer_due", "5"),
    );
    expect(e.details?.[0]?.path).toBe("branchId");
    expect(
      (await call(addOpening, "owner_a", { ...opening(c, "customer_due", "5"), key: null })).status,
    ).toBe(422);
    expect((await balanceOf("customer", c)).due).toBe(0);
  });

  it("reverses an unpaid one, which leaves nothing due, and lets the right amount be entered", async () => {
    const c = await contactOf("customer", "Reverse Me");
    const r = await ok(addOpening, "owner_a", opening(c, "customer_due", "90"));
    await refused(422, "VALIDATION", reverseOpening, "owner_a", {
      id: r.id,
      body: { reason: "" },
    });
    await refused(404, "NOT_FOUND", reverseOpening, "owner_b", {
      id: r.id,
      body: { reason: "wrong" },
    });
    await refused(404, "NOT_FOUND", reverseOpening, "manager_a2", {
      id: r.id,
      body: { reason: "wrong" },
    });
    await ok(reverseOpening, "owner_a", { id: r.id, body: { reason: "Wrong amount" } });
    await refused(409, "ALREADY_REVERSED", reverseOpening, "owner_a", {
      id: r.id,
      body: { reason: "again" },
    });
    const b = await agrees("customer", c);
    expect(b.due).toBe(0);
    expect(b.ledger.rows.map((x) => [x.kind, x.amount])).toEqual([
      ["opening", 9_000],
      ["opening_reversal", -9_000],
    ]);
    await ok(addOpening, "owner_a", opening(c, "customer_due", "80"));
    expect((await agrees("customer", c)).due).toBe(8_000);
  });

  it("is paid before the sales; once paid on, it can no longer be reversed", async () => {
    const c = await contactOf("customer", "Pays Opening");
    const s = await sale(c, 3, null);
    const o = await ok(addOpening, "owner_a", opening(c, "customer_due", "50"));
    const first = await receive(c, "20");
    expect(first.status, first.text).toBe(201);
    expect(first.body).toMatchObject({
      paidOpening: [{ id: o.id, amount: 2_000 }],
      paid: [],
      toAdvance: 0,
    });
    await refused(409, "OPENING_PAID", reverseOpening, "owner_a", {
      id: o.id,
      body: { reason: "wrong" },
    });
    const second = (await receive(c, "70")).body;
    expect(second.paidOpening).toMatchObject([{ id: o.id, amount: 3_000 }]);
    expect(second.paid).toMatchObject([{ saleId: s.id, amount: 3_000 }]);
    expect(second.toAdvance).toBe(1_000);
    expect(await agrees("customer", c)).toMatchObject({ due: 0, credit: 1_000 });
  });

  it("counts against the credit limit", async () => {
    const c = await contactOf("customer", "Limited", { creditLimit: "100" });
    await ok(addOpening, "owner_a", opening(c, "customer_due", "80"));
    const res = await call(postSale, "cashier_a", {
      body: {
        customerId: c,
        lines: [{ productId: napa, quantity: "3", discount: { type: "none", value: "" } }],
        discount: { type: "none", value: "" },
        payments: [],
      },
    });
    expect(res.status, res.text).toBeGreaterThanOrEqual(400);
    await sale(c, 2, null);
    expect((await balanceOf("customer", c)).due).toBe(10_000);
  });

  it("lists, filters, totals and exports", async () => {
    const all = await ok(listOpenings, "owner_a", { query: "?pageSize=100" });
    expect(all.total).toBeGreaterThan(4);
    const paid = await ok(listOpenings, "owner_a", { query: "?status=paid" });
    expect(paid.items.map((r: { contactName: string }) => r.contactName)).toEqual(["Pays Opening"]);
    const rev = await ok(listOpenings, "owner_a", { query: "?status=reversed" });
    expect(rev.items.map((r: { contactName: string }) => r.contactName)).toEqual(["Reverse Me"]);
    const supplier = await ok(listOpenings, "owner_a", { query: "?side=supplier_due" });
    expect(supplier.items.every((r: { side: string }) => r.side === "supplier_due")).toBe(true);
    const a2 = await ok(listOpenings, "manager_a2", { query: "?pageSize=100" });
    expect(a2.items.map((r: { branchName: string }) => r.branchName)).toEqual(["Second"]);
    expect((await ok(listOpenings, "owner_b")).total).toBe(0);
    const file = await call(exportOpenings, "owner_a", { query: "?format=csv&q=Opening%20One" });
    expect(file.text).toContain("Opening One");
    expect(file.text).toContain("500.50");
  });
});

describe("advance refunds (D111)", () => {
  const refund = (id: string, amount: string, who = "manager_a", over = {}) => ({
    id,
    body: { amount, method: "cash", reference: "", note: "", ...over },
    who,
  });
  const send = ({ who, ...o }: ReturnType<typeof refund>, key?: string) =>
    call(refundRoute, who, { ...o, key });

  it("pays advance back from the drawer, never more than the advance or the cash in it", async () => {
    const c = await contactOf("customer", "Advance One");
    expect((await receive(c, "100", "manager_a")).status).toBe(201);
    const before = await drawer("manager_a");
    const over = await send(refund(c, "100.01"));
    expect([409, 422]).toContain(over.status);
    const key = newKey();
    const r = await send(refund(c, "60"), key);
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({ amount: 6_000, advance: 4_000 });
    expect(r.body.refNo).toMatch(/^AR\d{4}\/\d{4}$/);
    expect((await send(refund(c, "60"), key)).status).toBe(200);
    const after = await drawer("manager_a");
    expect(before.expectedCash - after.expectedCash).toBe(6_000);
    expect(after.cashAdvances - before.cashAdvances).toBe(6_000);
    const b = await agrees("customer", c);
    expect(b).toMatchObject({ due: 0, credit: 4_000 });
    expect(b.ledger.rows.map((x) => x.kind)).toEqual(["customer_payment", "advance_refund"]);
    const pay = await registerPayments((await loadCtx("manager_a"))!, after.id);
    expect(pay.advancesPaid).toBe(6_000);
  });

  it("two people cannot pay the same advance back", async () => {
    const c = await contactOf("customer", "Advance Race");
    await receive(c, "50", "owner_a");
    await receive(await contactOf("customer", "Filler"), "50", "manager_a");
    const res = await Promise.all([
      send(refund(c, "50", "owner_a")),
      send(refund(c, "50", "manager_a")),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await agrees("customer", c)).toMatchObject({ credit: 0 });
  });

  it("refuses short drawers, other businesses and users without the permission", async () => {
    const c = await contactOf("customer", "Advance Short");
    await receive(c, "900", "cashier_a");
    const e = await send(refund(c, "900", "manager_a2"));
    expect([e.status, e.body.error.code]).toEqual([409, "REGISTER_SHORT"]);
    // Money that is not cash does not need the drawer.
    expect((await send(refund(c, "5", "manager_a2", { method: "bkash" }))).status).toBe(201);
    expect((await send(refund(c, "5", "cashier_a"))).status).toBe(403);
    expect((await send(refund(c, "5", "owner_b"))).body.error.code).toBe("REGISTER_REQUIRED");
    expect((await balanceOf("customer", c)).credit).toBe(89_500);
  });
});

const loadCtx = (username: string) =>
  loadStaffContext(new Headers({ cookie: cookies[username]! }), undefined);

describe("supplier openings and drawer payments (D110, D112)", () => {
  it("pays the opening balance first, then the oldest purchase, from the drawer", async () => {
    const s = await contactOf("supplier", "Drawer Supplier");
    const p = await buy(s, 50);
    const o = await ok(addOpening, "owner_a", opening(s, "supplier_due", "30"));
    expect(await agrees("supplier", s)).toMatchObject({ due: 8_000, credit: 0 });
    const before = await drawer("owner_a");
    const r = await ok(paySupplierRoute, "owner_a", {
      id: s,
      body: payBody("45", { fromRegister: true }),
    });
    expect(r.allocations.map((a: Json) => [a.purchaseId, a.amount])).toEqual([
      [null, 3_000],
      [p, 1_500],
    ]);
    const after = await drawer("owner_a");
    expect(before.expectedCash - after.expectedCash).toBe(4_500);
    expect(after.cashSuppliers).toBe(before.cashSuppliers + 4_500);
    await refused(409, "OPENING_PAID", reverseOpening, "owner_a", {
      id: o.id,
      body: { reason: "wrong" },
    });
    const l = (await agrees("supplier", s)).ledger;
    const paid = l.rows
      .filter((x) => x.kind === "supplier_payment")
      .sort((a, b) => a.amount - b.amount);
    expect(paid).toHaveLength(2);

    // Reversing puts the cash back while the register is still open.
    await ok(reversePaymentRoute, "owner_a", {
      id: paid[0]!.paymentId!,
      body: { reason: "Typed twice" },
    });
    expect((await drawer("owner_a")).expectedCash).toBe(before.expectedCash - 1_500);
    expect(await agrees("supplier", s)).toMatchObject({ due: 6_500 });
    await refused(409, "ALREADY_REVERSED", reversePaymentRoute, "owner_a", {
      id: paid[0]!.paymentId!,
      body: { reason: "Again" },
    });
    // Nothing is paid on the opening balance any more, so it can go.
    await ok(reverseOpening, "owner_a", { id: o.id, body: { reason: "Not owed" } });
    expect(await agrees("supplier", s)).toMatchObject({ due: 3_500 });
  });

  it("does not touch the drawer unless asked, and refuses what the drawer cannot do", async () => {
    const s = await contactOf("supplier", "Careful Supplier");
    const p = await buy(s, 5000);
    const before = (await drawer("owner_a")).expectedCash;
    await ok(payPurchaseRoute, "owner_a", { id: p, body: payBody("1") });
    expect((await drawer("owner_a")).expectedCash).toBe(before);
    const e = await refused(422, "VALIDATION", payPurchaseRoute, "owner_a", {
      id: p,
      body: payBody("1", { fromRegister: true, paidOn: day(-1) }),
    });
    expect(e.details?.[0]?.path).toBe("paidOn");
    await refused(409, "REGISTER_SHORT", payPurchaseRoute, "owner_a", {
      id: p,
      body: payBody("4000", { fromRegister: true }),
    });
    // bKash from the shift: shown with the shift, not taken from the cash.
    await ok(payPurchaseRoute, "owner_a", {
      id: p,
      body: payBody("2", { fromRegister: true, method: "bkash" }),
    });
    const now = await drawer("owner_a");
    expect(now.expectedCash).toBe(before);
    const pay = await registerPayments((await loadCtx("owner_a"))!, now.id);
    expect(pay.suppliers).toContainEqual({ method: "bkash", amount: 200 });
  });

  it("two payments at once cannot take more cash than the drawer holds", async () => {
    const s = await contactOf("supplier", "Race Drawer");
    const p = await buy(s, 5000);
    const cash = (await drawer("owner_a")).expectedCash as number;
    const amount = (cash / 100).toFixed(2);
    const res = await Promise.all(
      [1, 2].map(() =>
        call(payPurchaseRoute, "owner_a", { id: p, body: payBody(amount, { fromRegister: true }) }),
      ),
    );
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await drawer("owner_a")).expectedCash).toBe(0);
  });

  it("the closed shift keeps its figures, and a later reversal does not change them", async () => {
    const s = await contactOf("supplier", "After Close");
    const p = await buy(s, 100);
    await receive(await contactOf("customer", "Brings Cash"), "80", "manager_a");
    const paid = await ok(payPurchaseRoute, "manager_a", {
      id: p,
      body: payBody("30", { fromRegister: true }),
    });
    const reg = await drawer("manager_a");
    await ok(closeRoute, "manager_a", {
      id: reg.id,
      body: {
        countedCash: (reg.expectedCash / 100).toFixed(2),
        cardSlips: "0",
        cheques: "0",
        note: "",
        expectedCash: reg.expectedCash,
      },
    });
    await ok(reversePaymentRoute, "manager_a", {
      id: paid.id,
      body: { reason: "Returned the cash" },
    });
    const [row] =
      await sql`select expected_cash::int e, counted_cash::int c from cash_register where id = ${reg.id}`;
    expect(row).toEqual({ e: reg.expectedCash, c: reg.expectedCash });
    const file = await call(exportRegisters, "owner_a", { query: "?format=csv&status=closed" });
    expect(file.text).toContain("Paid To Suppliers");
    expect(file.text.trim().split("\n")).toHaveLength(2);
    expect(await agrees("supplier", s)).toMatchObject({ due: 10_000 });
  });

  it("a purchase return is what the supplier owes back", async () => {
    const s = await contactOf("supplier", "Return Supplier");
    const p = await buy(s, 40);
    const view = await ok(getPurchase, "owner_a", { id: p });
    await ok(postPurchaseReturn, "owner_a", {
      body: {
        purchaseId: p,
        returnDate: TODAY,
        note: "",
        lines: [{ purchaseLineId: view.lines[0].id, quantity: "10" }],
      },
    });
    const b = await agrees("supplier", s);
    expect(b).toMatchObject({ due: 4_000, credit: 1_000 });
    expect(b.ledger.rows.map((r) => r.kind)).toEqual(["purchase", "purchase_return"]);
  });
});

describe("ledgers and dues (D113)", () => {
  it("follows a sale, its payment, a return and a period", async () => {
    const c = await contactOf("customer", "Ledger Life");
    await ok(addOpening, "owner_a", opening(c, "customer_due", "10", { balanceDate: day(-5) }));
    const s = await sale(c, 10, "40");
    const form = await ok(saleForm, "owner_a", { id: s.id });
    await ok(postSaleReturn, "owner_a", {
      id: s.id,
      body: {
        lines: [
          { saleLineId: form.lots[0].saleLineId, batchId: form.lots[0].batchId, quantity: "2" },
        ],
        refundMethod: "cash",
        note: "",
      },
    });
    const b = await agrees("customer", c);
    expect(b).toMatchObject({ due: 5_000, credit: 0 });
    expect(b.ledger.rows.map((r) => [r.kind, r.amount, r.balance])).toEqual([
      ["opening", 1_000, 1_000],
      ["sale", 10_000, 11_000],
      ["sale_payment", -4_000, 7_000],
      ["sale_return", -2_000, 5_000],
    ]);
    const period = await ledgerOf("customer", c, `?from=${TODAY}`);
    expect(period).toMatchObject({
      broughtForward: 1_000,
      added: 10_000,
      taken: 6_000,
      closing: 5_000,
    });
    const past = await ledgerOf("customer", c, `?to=${day(-1)}`);
    expect(past).toMatchObject({ closing: 1_000 });
    const file = await call(customerLedger, "owner_a", { id: c, query: "?format=csv" });
    expect(file.text).toContain("Balance brought forward");
    expect(file.text).toContain(s.invoiceNo);
  });

  it("shows another location's entries of a customer as one line without its documents", async () => {
    const c = await contactOf("customer", "Two Places");
    const s = await sale(c, 4, null);
    await sale(c, 1, null, "manager_a2");
    const own = await ledgerOf("customer", c, "", "manager_a2");
    expect(own.closing).toBe(5_000);
    const other = own.rows.find((r) => r.kind === "other_locations")!;
    expect(other).toMatchObject({ amount: 4_000, refNo: null, link: null, branchName: null });
    expect(JSON.stringify(own)).not.toContain(s.invoiceNo);
  });

  it("the overview adds up to the lists; the lists filter and export", async () => {
    const o = await ok(overview, "owner_a");
    for (const side of ["customer", "supplier"] as const) {
      const list = await ok(side === "customer" ? customerList : supplierList, "owner_a", {
        query: "?show=open&pageSize=100",
      });
      const sum = (k: string) => list.items.reduce((a: number, r: Json) => a + r[k], 0);
      expect(o[side].due).toBe(sum("due"));
      expect(o[side].credit).toBe(sum("credit"));
      expect(list.dueTotal).toBe(sum("due"));
    }
    const found = await ok(customerList, "owner_a", { query: "?q=ledger%20life" });
    expect(found.items).toHaveLength(1);
    const file = await call(balanceExport, "owner_a", { query: "?format=csv&q=ledger%20life" });
    expect(file.text.trim().split("\n")).toHaveLength(2);
  });

  it("needs the permission and stays inside the business", async () => {
    const c = await contactOf("customer", "Private");
    for (const [route, opts] of [
      [overview, {}],
      [customerList, {}],
      [supplierList, {}],
      [customerLedger, { id: c }],
      [listOpenings, {}],
      [exportOpenings, {}],
      [balanceExport, {}],
      [addOpening, opening(c, "customer_due", "5")],
    ] as const) {
      expect((await call(route, null, opts)).status).toBe(401);
      expect((await call(route, "cashier_a", opts)).status).toBe(403);
    }
    expect((await call(customerLedger, "owner_b", { id: c })).status).toBe(404);
    expect((await call(supplierLedger, "owner_a", { id: c })).status).toBe(404);
    expect((await call(customerLedger, "owner_a", { id: "nonsense" })).status).toBe(404);
  });
});

describe("held medicine (D108) and the sell return list", () => {
  const shelf = async (lot: string) =>
    (
      await sql<
        { q: number }[]
      >`select quantity q from stock_balance where batch_id = ${lots[lot]!}`
    )[0]!.q;
  const heldNow = async (who = "owner_a") =>
    (await ok(listHeld, who, { query: "?pageSize=100" })) as { items: Json[]; units: number };
  const body = (action: string, quantity: string, over = {}) => ({
    body: {
      action,
      branchId: branches.A1,
      batchId: lots.L1,
      quantity,
      reason: "Checked the strip",
      ...over,
    },
  });

  it("puts units back on the shelf or writes them off, never more than are held", async () => {
    const s = await sale(undefined, 10, "100");
    const form = await ok(saleForm, "owner_a", { id: s.id });
    await receive(await contactOf("customer", "More Cash"), "500", "owner_a");
    await ok(postSaleReturn, "owner_a", {
      id: s.id,
      body: {
        lines: [
          { saleLineId: form.lots[0].saleLineId, batchId: form.lots[0].batchId, quantity: "10" },
        ],
        refundMethod: "cash",
        note: "",
      },
    });
    const start = (await heldNow()).units;
    expect(start).toBe(12);
    const onShelf = await shelf("L1");
    await refused(422, "VALIDATION", resolveHeld, "owner_a", body("release", "13"));
    await refused(422, "VALIDATION", resolveHeld, "owner_a", body("release", "0"));
    await refused(422, "VALIDATION", resolveHeld, "owner_a", body("release", "1", { reason: "" }));
    const key = newKey();
    expect((await call(resolveHeld, "owner_a", { ...body("release", "5"), key })).status).toBe(201);
    expect((await call(resolveHeld, "owner_a", { ...body("release", "5"), key })).status).toBe(200);
    expect(await shelf("L1")).toBe(onShelf + 5);
    await ok(resolveHeld, "manager_a", body("write_off", "3"));
    expect(await shelf("L1")).toBe(onShelf + 5);
    expect((await heldNow()).units).toBe(4);
    const history = await ok(listHeld, "owner_a", { query: "?view=history" });
    expect(history.items.slice(0, 2).map((r: Json) => [r.type, r.quantity])).toEqual([
      ["write_off", -3],
      ["release", -5],
    ]);
    const [move] =
      await sql`select type, quantity from stock_movement where batch_id = ${lots.L1!} order by id desc limit 1`;
    expect(move).toEqual({ type: "return_release", quantity: 5 });
  });

  it("two people cannot release the same units", async () => {
    const onShelf = await shelf("L1");
    const res = await Promise.all(
      ["owner_a", "manager_a"].map((who) => call(resolveHeld, who, body("release", "3"))),
    );
    expect(res.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await shelf("L1")).toBe(onShelf + 3);
  });

  it("an expired lot can only be written off", async () => {
    const kept = (
      await sql<{ d: string }[]>`select expiry_date::text d from batch where id = ${lots.L1!}`
    )[0]!.d;
    await sql`update batch set expiry_date = ${TODAY} where id = ${lots.L1!}`;
    await refused(409, "LOT_EXPIRED", resolveHeld, "owner_a", body("release", "1"));
    expect((await ok(listHeld, "owner_a", { query: "?expiry=expired" })).items).toHaveLength(1);
    await ok(resolveHeld, "owner_a", body("write_off", "1"));
    await sql`update batch set expiry_date = ${kept} where id = ${lots.L1!}`;
    expect((await heldNow()).units).toBe(0);
    await refused(404, "NOT_FOUND", resolveHeld, "owner_a", body("write_off", "1"));
  });

  it("needs stock.release, and only one's own locations", async () => {
    expect((await call(resolveHeld, "cashier_a", body("release", "1"))).status).toBe(403);
    expect((await call(listHeld, "cashier_a")).status).toBe(403);
    expect((await call(resolveHeld, "manager_a2", body("release", "1"))).status).toBe(404);
    expect((await call(resolveHeld, "owner_b", body("release", "1"))).status).toBe(404);
    expect((await ok(listHeld, "manager_a2", { query: "?view=history" })).total).toBe(0);
    const file = await call(exportHeld, "owner_a", { query: "?format=csv&view=history" });
    expect(file.text).toContain("Written off");
  });

  it("lists returns with totals over every match, inside the caller's reach", async () => {
    const all = await ok(listSaleReturns, "owner_a");
    expect(all.total).toBe(2);
    expect(all.grandTotal).toBe(12_000);
    expect(all.refundTotal).toBe(10_000);
    expect((await ok(listSaleReturns, "owner_a", { query: "?q=Ledger%20Life" })).total).toBe(1);
    expect((await ok(listSaleReturns, "manager_a2")).total).toBe(0);
    expect((await ok(listSaleReturns, "owner_b")).total).toBe(0);
    expect((await call(listSaleReturns, null)).status).toBe(401);
    const file = await call(exportSaleReturns, "owner_a", { query: "?format=csv" });
    expect(file.text.trim().split("\n")).toHaveLength(3);
  });
});

describe("the database keeps the books itself", () => {
  it("refuses changes to openings and refunds, and figures that do not match", async () => {
    for (const table of [
      "opening_balance",
      "advance_refund",
      "customer_payment_opening",
      "advance_refund_source",
    ]) {
      await expect(
        sql.unsafe(`update ${table} set created_at = created_at`),
        table,
      ).rejects.toThrow();
      await expect(sql.unsafe(`delete from ${table}`), table).rejects.toThrow();
    }
    // An advance refund without its sources.
    const [r] = await sql`select * from advance_refund limit 1`;
    await expect(
      sql.begin(
        (
          tx,
        ) => tx`insert into advance_refund (organization_id, branch_id, register_id, customer_id, ref_no, method, amount, paid_on, created_by)
          values (${r!.organization_id}, ${r!.branch_id}, ${r!.register_id}, ${r!.customer_id}, 'AR-X', 'cash', 100, ${TODAY}, ${r!.created_by})`,
      ),
    ).rejects.toThrow();
  });
});
