import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GET as getSupplierDue,
  POST as postSupplierPay,
} from "@/app/api/v1/contacts/[id]/supplier-payments/route";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import {
  GET as getPayments,
  POST as postPayment,
} from "@/app/api/v1/purchases/[id]/payments/route";
import { GET as getPurchase, PATCH as patchPurchase } from "@/app/api/v1/purchases/[id]/route";
import { GET as exportPurchases } from "@/app/api/v1/purchases/export/route";
import { GET as listPurchases, POST as postPurchase } from "@/app/api/v1/purchases/route";
import { POST as postReverse } from "@/app/api/v1/supplier-payments/[id]/reverse/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate, formatDisplayDate } from "@/lib/dates";
import { dueDate } from "@/lib/payments";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import {
  auditEvent,
  branch,
  purchase,
  role,
  rolePermission,
  supplierPayment,
  user,
} from "@/server/db/schema";
import { ensureOrganization } from "@/server/domain/organization";
import { dueDateSql, supplierDues } from "@/server/domain/supplier-payments";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
const PASSWORD = "Payment-Pass-2026";
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const TODAY = businessDate(new Date());
const daysAgo = (n: number) => {
  const [y, m, d] = TODAY.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10);
};
let orgA = "";
let tablet = "";
let napa = "";
let supplier = "";
let supplier2 = "";
let customerOnly = "";
let supplierB = "";
let keySeq = 0;
const newKey = () => `payment-key-${String(++keySeq).padStart(6, "0")}`;

type ErrBody = {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
};
type Figures = {
  paid: number;
  due: number;
  dueDate: string | null;
  paymentStatus: string;
};
type Row = Figures & {
  id: string;
  referenceNo: string;
  status: string;
  total: number;
  purchaseDate: string;
};
type List = {
  items: Row[];
  total: number;
  grandTotal: number;
  paidTotal: number;
  dueTotal: number;
};
type Payment = {
  id: string;
  amount: number;
  method: string;
  paidOn: string;
  reference: string | null;
  note: string | null;
  reversesId: string | null;
  reversed: boolean;
  addedBy: string | null;
};
type Payments = Figures & { purchaseId: string; total: number; payments: Payment[] };
type PayResult = { id: string; purchaseId: string; amount: number; due: number };
type SupplierDue = {
  supplierId: string;
  due: number;
  purchases: (Figures & { id: string; referenceNo: string; total: number })[];
};
type SupplierPay = {
  supplierId: string;
  groupId: string;
  amount: number;
  allocations: { purchaseId: string; referenceNo: string; amount: number }[];
  due: number;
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

/** A purchase of `quantity` Napa at ৳1.00: its total is `quantity` taka. */
const purchaseBody = (over: Record<string, unknown> = {}, quantity = 100) => ({
  branchId: branches.A1,
  supplierId: supplier,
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
      unitId: tablet,
      quantity: String(quantity),
      unitCost: "1.00",
      lotNumber: "",
      noExpiry: true,
    },
  ],
  ...over,
});
const createPurchase = (who: string, b: unknown, key = newKey()) =>
  postPurchase(req("POST", "/api/v1/purchases", { who, body: b, key }), noParams);
const bought = async (over: Record<string, unknown> = {}, quantity = 100, who = "owner_a") => {
  const res = await createPurchase(who, purchaseBody(over, quantity));
  expect(res.status, await res.clone().text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
};
const payBody = (over: Record<string, unknown> = {}) => ({
  amount: "40",
  method: "cash",
  paidOn: TODAY,
  reference: "",
  note: "",
  ...over,
});
const pay = (who: string | undefined, id: string, b: unknown, key: string | undefined = newKey()) =>
  postPayment(req("POST", `/api/v1/purchases/${id}/payments`, { who, body: b, key }), idParams(id));
const paid = async (id: string, over: Record<string, unknown> = {}, who = "owner_a") => {
  const res = await pay(who, id, payBody(over));
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as PayResult;
};
const payments = async (who: string, id: string) => {
  const res = await getPayments(
    req("GET", `/api/v1/purchases/${id}/payments`, { who }),
    idParams(id),
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as Payments;
};
const reverse = (who: string, id: string, reason: unknown = "Entered twice") =>
  postReverse(
    req("POST", `/api/v1/supplier-payments/${id}/reverse`, { who, body: { reason } }),
    idParams(id),
  );
const list = async (who: string, qs = "") => {
  const res = await listPurchases(
    req("GET", `/api/v1/purchases?pageSize=100&${qs}`, { who }),
    noParams,
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as List;
};
const supplierDue = (who: string, id: string) =>
  getSupplierDue(req("GET", `/api/v1/contacts/${id}/supplier-payments`, { who }), idParams(id));
const paySupplier = (who: string, id: string, b: unknown, key = newKey()) =>
  postSupplierPay(
    req("POST", `/api/v1/contacts/${id}/supplier-payments`, { who, body: b, key }),
    idParams(id),
  );
const countPayments = async () =>
  (await sql<{ n: number }[]>`select count(*)::int as n from supplier_payment`)[0]!.n;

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
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["buyer_a", orgA, "Buyer", null],
    ["payer_a1", orgA, "Payer", "A1"],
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
  await productOf("owner_b", "Napa B", tabletB);
});

afterAll(async () => {
  await sql.end();
});

describe("supplier payments (M04.03)", () => {
  it("default roles: Manager may pay, Cashier may not; the owner has every permission", async () => {
    const perms = async (name: string) =>
      (
        await db
          .select({ p: rolePermission.permission })
          .from(rolePermission)
          .innerJoin(role, eq(role.id, rolePermission.roleId))
          .where(eq(role.name, name))
      ).map((r) => r.p);
    expect(await perms("Manager")).toContain("purchases.pay");
    expect(await perms("Cashier")).not.toContain("purchases.pay");
  });

  it("refuses the signed-out, the unpermitted and a missing request key", async () => {
    const id = await bought();
    expect((await pay(undefined, id, payBody())).status).toBe(401);
    for (const who of ["viewer_a", "buyer_a", "cashier_a"]) {
      expect((await pay(who, id, payBody())).status, who).toBe(403);
    }
    const noKey = await postPayment(
      req("POST", `/api/v1/purchases/${id}/payments`, { who: "owner_a", body: payBody() }),
      idParams(id),
    );
    expect(noKey.status).toBe(422);
    expect((await reverse("viewer_a", crypto.randomUUID())).status).toBe(403);
    expect((await paySupplier("buyer_a", supplier, payBody())).status).toBe(403);
    // Reading needs purchases.view.
    expect((await payments("viewer_a", id)).payments).toEqual([]);
    const denied = await getPayments(
      req("GET", `/api/v1/purchases/${id}/payments`, { who: "cashier_a" }),
      idParams(id),
    );
    expect(denied.status).toBe(403);
    expect((await supplierDue("cashier_a", supplier)).status).toBe(403);
    expect(await countPayments()).toBe(0);
  });

  it("names every invalid field and saves nothing", async () => {
    const id = await bought();
    const before = await countPayments();
    for (const amount of ["0", "-5", "1.234", "abc", "", "1e3"]) {
      const res = await pay("owner_a", id, payBody({ amount }));
      expect(
        (await issues(res)).map((d) => d.path),
        amount,
      ).toEqual(["amount"]);
    }
    const many = await pay(
      "owner_a",
      id,
      payBody({ method: "gold", paidOn: "2026-02-30", reference: "x".repeat(61) }),
    );
    expect((await issues(many)).map((d) => d.path).sort()).toEqual([
      "method",
      "paidOn",
      "reference",
    ]);
    const future = await pay("owner_a", id, payBody({ paidOn: "2999-01-01" }));
    expect((await issues(future)).map((d) => d.path)).toEqual(["paidOn"]);
    const ancient = await pay("owner_a", id, payBody({ paidOn: "1999-12-31" }));
    expect((await issues(ancient)).map((d) => d.path)).toEqual(["paidOn"]);
    const over = await pay("owner_a", id, payBody({ amount: "100.01" }));
    expect(await issues(over)).toEqual([{ path: "amount", message: "Only ৳100.00 is due" }]);
    expect(await countPayments()).toBe(before);
  });

  it("records payments: partial, then paid in full, never more than is due", async () => {
    const id = await bought({ payTermValue: "30", payTermUnit: "days" });
    const start = await payments("viewer_a", id);
    expect(start).toMatchObject({
      total: 10000,
      paid: 0,
      due: 10000,
      paymentStatus: "due",
      dueDate: dueDate(TODAY, 30, "days"),
    });
    const first = await paid(
      id,
      { amount: "40.50", method: "bkash", reference: " TX-991 ", note: "First part" },
      "manager_a",
    );
    expect(first).toMatchObject({ purchaseId: id, amount: 4050, due: 5950 });
    const mid = await payments("owner_a", id);
    expect(mid).toMatchObject({ paid: 4050, due: 5950, paymentStatus: "partial" });
    expect(mid.payments).toHaveLength(1);
    expect(mid.payments[0]).toMatchObject({
      id: first.id,
      amount: 4050,
      method: "bkash",
      paidOn: TODAY,
      reference: "TX-991",
      note: "First part",
      reversesId: null,
      reversed: false,
      addedBy: "manager_a",
    });
    const tooMuch = await pay("owner_a", id, payBody({ amount: "59.51" }));
    expect((await issues(tooMuch))[0]!.message).toBe("Only ৳59.50 is due");
    expect((await paid(id, { amount: "59.50", paidOn: daysAgo(1) })).due).toBe(0);
    const done = await payments("owner_a", id);
    expect(done).toMatchObject({ paid: 10000, due: 0, paymentStatus: "paid" });
    const more = await pay("owner_a", id, payBody({ amount: "0.01" }));
    expect((await issues(more))[0]!.message).toBe("This purchase is already paid");
    // The purchase itself and the list carry the same figures.
    const res = await getPurchase(
      req("GET", `/api/v1/purchases/${id}`, { who: "owner_a" }),
      idParams(id),
    );
    expect((await res.json()) as Row).toMatchObject({ paid: 10000, due: 0, paymentStatus: "paid" });
    const [mgr] = await db.select().from(user).where(eq(user.name, "manager_a"));
    const events = await db.select().from(auditEvent).where(eq(auditEvent.entityId, id));
    const recorded = events.filter((e) => e.action === "supplier_payment.recorded");
    expect(recorded).toHaveLength(2);
    expect(recorded.find((e) => e.actorUserId === mgr!.id)?.data).toMatchObject({
      paymentId: first.id,
      amount: 4050,
      method: "bkash",
    });
  });

  it("takes no payment for a purchase that is not received", async () => {
    const id = await bought({ status: "ordered" });
    const res = await pay("owner_a", id, payBody());
    expect(res.status).toBe(409);
    expect((await errOf(res)).error.code).toBe("PURCHASE_NOT_RECEIVED");
    expect(await payments("owner_a", id)).toMatchObject({
      paid: 0,
      due: 0,
      paymentStatus: "none",
      payments: [],
    });
  });

  it("pays once when the same request arrives twice, and refuses a reused key", async () => {
    const id = await bought();
    const key = newKey();
    const [a, b] = await Promise.all([
      pay("owner_a", id, payBody(), key),
      pay("owner_a", id, payBody(), key),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect((await a.json()) as PayResult).toEqual((await b.json()) as PayResult);
    expect((await pay("owner_a", id, payBody(), key)).status).toBe(200);
    expect((await payments("owner_a", id)).paid).toBe(4000);
    const other = await pay("owner_a", id, payBody({ amount: "41" }), key);
    expect(other.status).toBe(409);
    expect((await errOf(other)).error.code).toBe("IDEMPOTENCY_KEY_REUSED");
    // A refused payment does not use up its key.
    const retryKey = newKey();
    expect((await pay("owner_a", id, payBody({ amount: "61" }), retryKey)).status).toBe(422);
    expect((await pay("owner_a", id, payBody({ amount: "60" }), retryKey)).status).toBe(201);
    expect((await payments("owner_a", id)).due).toBe(0);
  });

  it("never overpays when payments arrive together", async () => {
    const id = await bought();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => pay("owner_a", id, payBody({ amount: "30" }))),
    );
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 201, 201, 422, 422, 422]);
    expect(await payments("owner_a", id)).toMatchObject({ paid: 9000, due: 1000 });
  });

  it("reverses a payment once, with a reason, by an opposite entry", async () => {
    const id = await bought();
    const p = await paid(id, { amount: "100", method: "cheque", reference: "CHQ-1" });
    expect((await payments("owner_a", id)).paymentStatus).toBe("paid");
    for (const reason of ["", "  ", "no", "x".repeat(301), null, 7]) {
      const res = await reverse("owner_a", p.id, reason);
      expect((await issues(res)).map((d) => d.path)).toEqual(["reason"]);
    }
    const missing = await reverse("owner_a", crypto.randomUUID());
    expect(missing.status).toBe(404);
    expect((await reverse("owner_a", "not-an-id")).status).toBe(404);
    const [r1, r2] = await Promise.all([
      reverse("manager_a", p.id, "Cheque bounced"),
      reverse("manager_a", p.id, "Cheque bounced"),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const ok = r1.status === 201 ? r1 : r2;
    const refused = r1.status === 201 ? r2 : r1;
    expect((await errOf(refused)).error.code).toBe("ALREADY_REVERSED");
    const result = (await ok.json()) as PayResult;
    expect(result).toMatchObject({ purchaseId: id, amount: -10000, due: 10000 });
    const after = await payments("owner_a", id);
    expect(after).toMatchObject({ paid: 0, due: 10000, paymentStatus: "due" });
    expect(after.payments).toHaveLength(2);
    expect(after.payments[0]).toMatchObject({ id: p.id, amount: 10000, reversed: true });
    expect(after.payments[1]).toMatchObject({
      id: result.id,
      amount: -10000,
      method: "cheque",
      reference: "CHQ-1",
      note: "Cheque bounced",
      reversesId: p.id,
      reversed: false,
      paidOn: TODAY,
    });
    const again = await reverse("owner_a", p.id);
    expect(again.status).toBe(409);
    const ofReversal = await reverse("owner_a", result.id);
    expect(ofReversal.status).toBe(409);
    expect((await errOf(ofReversal)).error.code).toBe("NOT_REVERSIBLE");
    expect((await payments("owner_a", id)).payments).toHaveLength(2);
    // The amount is due again and can be paid again.
    expect((await paid(id, { amount: "100" })).due).toBe(0);
    const events = await db.select().from(auditEvent).where(eq(auditEvent.entityId, id));
    expect(events.filter((e) => e.action === "supplier_payment.reversed")).toHaveLength(1);
  });

  it("keeps payments append-only in the database itself", async () => {
    const id = await bought();
    const p = await paid(id);
    await expect(sql`update supplier_payment set amount = 1 where id = ${p.id}`).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`delete from supplier_payment where id = ${p.id}`).rejects.toThrow(
      /append-only/,
    );
    await expect(sql`truncate supplier_payment`).rejects.toThrow();
    await expect(sql`truncate supplier_payment cascade`).rejects.toThrow(/append-only/);
    const row = {
      organizationId: orgA,
      branchId: branches.A1!,
      supplierId: supplier,
      purchaseId: id,
      method: "cash" as const,
      paidOn: TODAY,
    };
    // A payment is positive, a reversal negative and linked; zero is neither.
    await expect(db.insert(supplierPayment).values({ ...row, amount: 0 })).rejects.toThrow();
    await expect(db.insert(supplierPayment).values({ ...row, amount: -5 })).rejects.toThrow();
    await expect(
      db.insert(supplierPayment).values({ ...row, amount: 5, reversesId: p.id }),
    ).rejects.toThrow();
    await db.insert(supplierPayment).values({ ...row, amount: -4000, reversesId: p.id });
    await expect(
      db.insert(supplierPayment).values({ ...row, amount: -4000, reversesId: p.id }),
    ).rejects.toThrow();
    // Another organization's branch cannot be attached.
    await expect(
      db.insert(supplierPayment).values({ ...row, branchId: branches.B1!, amount: 5 }),
    ).rejects.toThrow();
    expect((await payments("owner_a", id)).paid).toBe(0);
  });

  it("takes a payment while the purchase is saved as Received, in one transaction", async () => {
    const date = daysAgo(3);
    const res = await createPurchase(
      "manager_a",
      purchaseBody({ purchaseDate: date, payment: { amount: "25.00", method: "nagad" } }),
    );
    expect(res.status, await res.clone().text()).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const got = await payments("owner_a", id);
    expect(got).toMatchObject({ paid: 2500, due: 7500, paymentStatus: "partial" });
    expect(got.payments[0]).toMatchObject({ amount: 2500, method: "nagad", paidOn: date });
    // Blank and zero mean "nothing paid".
    for (const payment of [{ amount: "", method: "cash" }, { amount: "0" }, undefined]) {
      const none = await bought({ payment });
      expect((await payments("owner_a", none)).payments).toEqual([]);
    }
    const count = async () =>
      (await sql<{ n: number }[]>`select count(*)::int as n from purchase`)[0]!.n;
    const before = [await count(), await countPayments()];
    const tooMuch = await createPurchase(
      "owner_a",
      purchaseBody({ payment: { amount: "100.01", method: "cash" } }),
    );
    expect((await issues(tooMuch)).map((d) => d.path)).toEqual(["payment.amount"]);
    const ordered = await createPurchase(
      "owner_a",
      purchaseBody({ status: "ordered", payment: { amount: "10", method: "cash" } }),
    );
    expect((await issues(ordered)).map((d) => d.path)).toEqual(["payment.amount"]);
    const bad = await createPurchase(
      "owner_a",
      purchaseBody({ payment: { amount: "1.999", method: "cash" } }),
    );
    expect((await issues(bad)).map((d) => d.path)).toEqual(["payment.amount"]);
    const badMethod = await createPurchase(
      "owner_a",
      purchaseBody({ payment: { amount: "10", method: "shells" } }),
    );
    expect((await issues(badMethod)).map((d) => d.path)).toEqual(["payment.method"]);
    // Buying is not paying: without purchases.pay the whole purchase is refused.
    const buyer = await createPurchase(
      "buyer_a",
      purchaseBody({ payment: { amount: "10", method: "cash" } }),
    );
    expect(buyer.status).toBe(403);
    expect([await count(), await countPayments()]).toEqual(before);
    expect((await createPurchase("buyer_a", purchaseBody())).status).toBe(201);

    // Ordered first, then received with a payment through the edit form.
    const orderedId = await bought({ status: "ordered" });
    const current = (await (
      await getPurchase(
        req("GET", `/api/v1/purchases/${orderedId}`, { who: "owner_a" }),
        idParams(orderedId),
      )
    ).json()) as { updatedAt: string };
    const patched = await patchPurchase(
      req("PATCH", `/api/v1/purchases/${orderedId}`, {
        who: "owner_a",
        body: {
          ...purchaseBody({ payment: { amount: "100", method: "bank" } }),
          expectedUpdatedAt: current.updatedAt,
        },
      }),
      idParams(orderedId),
    );
    expect(patched.status, await patched.clone().text()).toBe(200);
    expect((await patched.json()) as Row).toMatchObject({
      status: "received",
      paid: 10000,
      due: 0,
      paymentStatus: "paid",
    });
  });

  it("pays a supplier: one amount over the unpaid purchases, oldest first", async () => {
    const oldest = await bought({ supplierId: supplier2, purchaseDate: daysAgo(20) }, 50);
    const middle = await bought({ supplierId: supplier2, purchaseDate: daysAgo(10) }, 80);
    const newest = await bought({ supplierId: supplier2, purchaseDate: daysAgo(1) }, 30);
    const other = await bought({ supplierId: supplier2, branchId: branches.A2 }, 70);
    await bought({ supplierId: supplier2, status: "ordered" }, 999);
    await paid(oldest, { amount: "20" });
    const due = (await (await supplierDue("viewer_a", supplier2)).json()) as SupplierDue;
    expect(due.due).toBe(3000 + 8000 + 3000 + 7000);
    expect(due.purchases.map((p) => [p.id, p.due])).toEqual([
      [oldest, 3000],
      [middle, 8000],
      [newest, 3000],
      [other, 7000],
    ]);
    // Someone who works only at A1 sees, and pays, only what A1 owes.
    const a1 = (await (await supplierDue("payer_a1", supplier2)).json()) as SupplierDue;
    expect(a1.due).toBe(14000);
    const over = await paySupplier("payer_a1", supplier2, payBody({ amount: "140.01" }));
    expect((await issues(over))[0]).toEqual({
      path: "amount",
      message: "Only ৳140.00 is due to this supplier",
    });
    const key = newKey();
    const b = payBody({ amount: "100", method: "bank", reference: "TRF-7", note: "Monthly" });
    const res = await paySupplier("payer_a1", supplier2, b, key);
    expect(res.status, await res.clone().text()).toBe(201);
    const result = (await res.json()) as SupplierPay;
    expect(result).toMatchObject({ supplierId: supplier2, amount: 10000, due: 4000 });
    expect(result.allocations.map((a) => [a.purchaseId, a.amount])).toEqual([
      [oldest, 3000],
      [middle, 7000],
    ]);
    const replay = await paySupplier("payer_a1", supplier2, b, key);
    expect(replay.status).toBe(200);
    expect((await replay.json()) as SupplierPay).toEqual(result);
    const rows = await db
      .select()
      .from(supplierPayment)
      .where(eq(supplierPayment.groupId, result.groupId));
    expect(rows.map((r) => r.amount).sort((x, y) => x - y)).toEqual([3000, 7000]);
    expect(rows.every((r) => r.method === "bank" && r.reference === "TRF-7")).toBe(true);
    expect(await payments("owner_a", oldest)).toMatchObject({ due: 0, paymentStatus: "paid" });
    expect(await payments("owner_a", middle)).toMatchObject({
      due: 1000,
      paymentStatus: "partial",
    });
    expect(await payments("owner_a", newest)).toMatchObject({ due: 3000 });
    expect(await payments("owner_a", other)).toMatchObject({ due: 7000 });
    // Paying everything that is left, from two requests at once: only one can win.
    const [x, y] = await Promise.all([
      paySupplier("owner_a", supplier2, payBody({ amount: "110" })),
      paySupplier("owner_a", supplier2, payBody({ amount: "110" })),
    ]);
    expect([x.status, y.status].sort()).toEqual([201, 422]);
    const end = (await (await supplierDue("owner_a", supplier2)).json()) as SupplierDue;
    expect(end).toMatchObject({ due: 0, purchases: [] });
    const nothing = await paySupplier("owner_a", supplier2, payBody({ amount: "1" }));
    expect((await issues(nothing))[0]!.message).toBe("Nothing is due to this supplier");
    // Not a supplier, another organization's supplier, no such contact.
    for (const id of [customerOnly, supplierB, crypto.randomUUID(), "nope"]) {
      expect((await supplierDue("owner_a", id)).status, id).toBe(404);
      expect((await paySupplier("owner_a", id, payBody())).status, id).toBe(404);
    }
    // The suppliers list reads the same due, per branch scope.
    const ctxOf = async (who: string) =>
      (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;
    const dues = await supplierDues(await ctxOf("owner_a"), [supplier, supplier2]);
    expect(dues.has(supplier2)).toBe(false);
    expect(dues.get(supplier)).toBeGreaterThan(0);
  });

  it("keeps organizations and branches apart", async () => {
    const a2 = await bought({ branchId: branches.A2 });
    const p = await paid(a2, { amount: "10" });
    for (const who of ["owner_b", "payer_a1"]) {
      expect((await pay(who, a2, payBody())).status, who).toBe(404);
      expect((await reverse(who, p.id)).status, who).toBe(404);
      const read = await getPayments(
        req("GET", `/api/v1/purchases/${a2}/payments`, { who }),
        idParams(a2),
      );
      expect(read.status, who).toBe(404);
    }
    expect(await payments("owner_a", a2)).toMatchObject({ paid: 1000, due: 9000 });
  });

  it("works out due dates and statuses the same way in SQL and in code", async () => {
    const cases: [string, string, "days" | "months"][] = [
      ["2024-01-31", "1", "months"],
      ["2025-01-31", "1", "months"],
      ["2025-08-31", "6", "months"],
      ["2024-02-29", "12", "months"],
      ["2025-12-15", "45", "days"],
      ["2024-02-28", "2", "days"],
      [daysAgo(30), "30", "days"],
      [daysAgo(31), "30", "days"],
    ];
    const ids: string[] = [];
    for (const [purchaseDate, payTermValue, payTermUnit] of cases) {
      ids.push(await bought({ purchaseDate, payTermValue, payTermUnit }, 10));
    }
    const fromSql = await db
      .select({ id: purchase.id, due: dueDateSql })
      .from(purchase)
      .where(inArray(purchase.id, ids));
    for (const [i, [date, value, unit]] of cases.entries()) {
      const expected = dueDate(date, Number(value), unit);
      expect(fromSql.find((r) => r.id === ids[i])?.due, `${date} + ${value} ${unit}`).toBe(
        expected,
      );
    }
    expect(dueDate("2024-01-31", 1, "months")).toBe("2024-02-29");
    expect(dueDate("2025-08-31", 6, "months")).toBe("2026-02-28");
    // Due today is not overdue yet; one day later it is.
    const all = await list("owner_a");
    const row = (id: string) => all.items.find((p) => p.id === id)!;
    expect(row(ids[6]!)).toMatchObject({ dueDate: TODAY, paymentStatus: "due" });
    expect(row(ids[7]!)).toMatchObject({ dueDate: daysAgo(1), paymentStatus: "overdue" });
    await paid(ids[7]!, { amount: "1" });
    await paid(ids[6]!, { amount: "1" });
    const again = await list("owner_a");
    expect(again.items.find((p) => p.id === ids[7])!.paymentStatus).toBe("partial_overdue");
    expect(again.items.find((p) => p.id === ids[6])!.paymentStatus).toBe("partial");
  });

  it("lists payment status and due, filters and sorts by them, and totals them", async () => {
    const all = await list("owner_a");
    expect(all.total).toBe(all.items.length);
    expect(all.paidTotal).toBe(all.items.reduce((n, p) => n + p.paid, 0));
    expect(all.dueTotal).toBe(all.items.reduce((n, p) => n + p.due, 0));
    expect(all.grandTotal).toBe(all.items.reduce((n, p) => n + p.total, 0));
    for (const p of all.items) {
      expect(p.due, p.referenceNo).toBe(p.status === "received" ? p.total - p.paid : 0);
      if (p.status === "ordered") expect(p.paymentStatus).toBe("none");
    }
    const seen = new Set<string>();
    for (const status of ["paid", "due", "partial", "overdue", "partial_overdue"]) {
      const got = await list("owner_a", `payment=${status}`);
      const want = all.items.filter((p) => p.paymentStatus === status);
      expect(got.items.map((p) => p.id).sort(), status).toEqual(want.map((p) => p.id).sort());
      expect(want.length, status).toBeGreaterThan(0);
      expect(got.dueTotal).toBe(want.reduce((n, p) => n + p.due, 0));
      for (const p of got.items) seen.add(p.id);
    }
    const unpaid = await list("owner_a", "payment=unpaid");
    expect(unpaid.items.map((p) => p.id).sort()).toEqual(
      all.items
        .filter((p) => p.due > 0)
        .map((p) => p.id)
        .sort(),
    );
    // Every received purchase has exactly one status; ordered ones have none.
    expect(seen.size).toBe(all.items.filter((p) => p.status === "received").length);
    const byDue = await list("owner_a", "sort=due&dir=desc");
    const dues = byDue.items.map((p) => p.due);
    expect(dues).toEqual([...dues].sort((a, b) => b - a));
    expect(dues[0]).toBeGreaterThan(0);
    const bad = await listPurchases(
      req("GET", "/api/v1/purchases?payment=maybe", { who: "owner_a" }),
      noParams,
    );
    expect(bad.status).toBe(422);

    const csv = await exportPurchases(
      req("GET", "/api/v1/purchases/export?payment=partial_overdue", { who: "viewer_a" }),
      noParams,
    );
    const rows = (await csv.text()).replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(rows[0]).toBe(
      "Date,Reference No,Location,Supplier,Purchase Status,Subtotal,Discount,Grand Total,Paid,Payment Due,Payment Status,Due Date,Added By,Added On",
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain(
      `,Received,10.00,0.00,10.00,1.00,9.00,"Partially paid, overdue",${formatDisplayDate(daysAgo(1))},owner_a,`,
    );
  });
});
