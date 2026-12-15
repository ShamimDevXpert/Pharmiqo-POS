import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as listContactsRoute, POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as postPaymentRoute } from "@/app/api/v1/customer-payments/route";
import { GET as posCustomersRoute } from "@/app/api/v1/pos/customers/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { GET as currentRegister } from "@/app/api/v1/registers/current/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as getSaleRoute } from "@/app/api/v1/sales/[id]/route";
import { POST as postSaleRoute } from "@/app/api/v1/sales/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { loadStaffContext } from "@/server/auth/context";
import { createStaff } from "@/server/auth/staff";
import { branch, role, rolePermission } from "@/server/db/schema";
import {
  receiveCustomerPayment,
  type CustomerPaymentResult,
} from "@/server/domain/customer-payments";
import { ensureOrganization } from "@/server/domain/organization";
import { registerPayments, type SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

const { sql, db } = openTestDb();
// A throwaway password for users that exist only in the test database.
const LOGIN = ["Receipts", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const noParams = { params: Promise.resolve({}) };
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const products: Record<string, string> = {};
const customers: Record<string, string> = {};
let walkIn = "";
let supplierOnly = "";
let keySeq = 0;
const newKey = () => `receipt-test-key-${String(++keySeq).padStart(6, "0")}`;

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
const pay = (who: string | undefined, body: unknown, key: string | null = newKey()) =>
  postPaymentRoute(
    req("POST", "/api/v1/customer-payments", { who, body, key: key ?? undefined }),
    noParams,
  );
const paid = async (who: string, body: unknown) => {
  const res = await pay(who, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as CustomerPaymentResult;
};
const sell = (who: string, body: unknown, key = newKey()) =>
  postSaleRoute(req("POST", "/api/v1/sales", { who, body, key }), noParams);
const sold = async (who: string, body: unknown) => {
  const res = await sell(who, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return (await res.json()) as { id: string; invoiceNo: string; total: number; due: number };
};
const getSale = async (who: string, id: string) => {
  const res = await getSaleRoute(req("GET", `/api/v1/sales/${id}`, { who }), idParams(id));
  expect(res.status, await res.clone().text()).toBe(200);
  return (await res.json()) as SaleView;
};
const code = async (res: Response, status: number) => {
  expect(res.status, await res.clone().text()).toBe(status);
  return ((await res.json()) as Problem).error.code;
};
const paths = async (res: Response) =>
  ((await res.clone().json()) as Problem).error.details?.map((d) => d.path) ?? [];
const count = async (table: string) =>
  Number((await sql.unsafe<{ n: string }[]>(`select count(*) n from ${table}`))[0]!.n);
const books = async () => ({
  receipts: await count("customer_payment"),
  payments: await count("sale_payment"),
  sales: await count("sale"),
});
const expected = async (who: string) => {
  const res = await currentRegister(req("GET", "/api/v1/registers/current", { who }), noParams);
  return (
    (await res.json()) as { register: { id: string; expectedCash: number; cashReceipts: number } }
  ).register;
};
const balances = async (who: string, customerId: string | undefined) => {
  const res = await posCustomersRoute(
    req("GET", `/api/v1/pos/customers?q=&limit=20`, { who }),
    noParams,
  );
  const items = ((await res.json()) as { items: { id: string; due: number; advance: number }[] })
    .items;
  const c = items.find((i) => i.id === customerId)!;
  return { due: c.due, advance: c.advance };
};
/** A credit sale of `n` × ৳10 to `customer`, nothing paid. */
const creditSale = (who: string, customer: string | undefined, n: number) =>
  sold(who, { customerId: customer, lines: [{ productId: products.ten, quantity: String(n) }] });
const ctxOf = async (who: string) =>
  (await loadStaffContext(new Headers({ cookie: cookies[who]! }), undefined))!;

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
  await db.insert(rolePermission).values([
    { roleId: viewer!.id, permission: "dashboard.view" },
    { roleId: viewer!.id, permission: "customers.view" },
  ]);
  for (const [username, org, roleName, only] of [
    ["owner_a", orgA, "Owner", null],
    ["manager_a", orgA, "Manager", null],
    ["cashier_a", orgA, "Cashier", null],
    ["cashier2_a", orgA, "Cashier", null],
    ["norgister_a", orgA, "Cashier", null],
    ["viewer_a", orgA, "Viewer", null],
    ["owner_b", orgB, "Owner", null],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: LOGIN,
      roleName,
      allBranches: only === null,
      branchIds: only ? [branches[only]!] : [],
    });
    const res = await authPost(
      "/sign-in/username",
      { username, password: LOGIN },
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
  const unit = await post(postUnit, "owner_a", "/api/v1/units", {
    name: "Tablet",
    shortName: "Tab",
    allowDecimal: false,
  });
  products.ten = await post(postProduct, "owner_a", "/api/v1/products", {
    name: "Ten Taka",
    barcodeType: "c128",
    unitId: unit,
    purchasePrice: "1.00",
    sellingPrice: "10.00",
    packs: [],
    barcodes: [],
  });
  const res = await postOpening(
    req("POST", `/api/v1/products/${products.ten}/opening-stock`, {
      who: "owner_a",
      key: newKey(),
      body: {
        branchId: branches.A1,
        lines: [{ quantity: "5000", unitCost: "1.00", lotNumber: "L", expiryDate: null }],
      },
    }),
    idParams(products.ten!),
  );
  expect(res.status, await res.clone().text()).toBe(201);
  for (const [key, name] of [
    ["rahim", "Rahim"],
    ["karim", "Karim"],
    ["salma", "Salma"],
    ["race", "Race"],
  ] as const) {
    customers[key] = await post(postContact, "owner_a", "/api/v1/contacts", {
      type: "customer",
      kind: "individual",
      firstName: name,
      mobile: `0171000000${Object.keys(customers).length}`,
    });
  }
  supplierOnly = await post(postContact, "owner_a", "/api/v1/contacts", {
    type: "supplier",
    kind: "business",
    businessName: "Only Supplies",
    mobile: "01810000000",
  });
  customers.b = await post(postContact, "owner_b", "/api/v1/contacts", {
    type: "customer",
    kind: "individual",
    firstName: "Bee",
    mobile: "01910000000",
  });
  const [w] = await sql<
    { id: string }[]
  >`select id from contact where organization_id = ${orgA} and is_default`;
  walkIn = w!.id;
  for (const who of ["owner_a", "manager_a", "cashier_a", "cashier2_a"]) {
    const r = await postOpen(
      req("POST", "/api/v1/registers", {
        who,
        body: { branchId: branches.A1, openingCash: "1000" },
      }),
      noParams,
    );
    expect(r.status, await r.clone().text()).toBe(201);
  }
});

afterAll(async () => {
  await sql.end();
});

describe("customer payments: dues and advance (M05.07)", () => {
  it("refuses the signed-out, those without the permission or a register, a missing key and wrong customers", async () => {
    const body = { customerId: customers.rahim, amount: "10", method: "cash" };
    const before = await books();
    expect(await code(await pay(undefined, body), 401)).toBe("UNAUTHENTICATED");
    expect(await code(await pay("viewer_a", body), 403)).toBe("FORBIDDEN");
    // The rule holds in the domain itself, not only at the endpoint.
    await expect(
      receiveCustomerPayment(
        await ctxOf("viewer_a"),
        {
          customerId: customers.rahim!,
          saleId: null,
          amount: 1000,
          method: "cash",
          reference: null,
          note: null,
        },
        newKey(),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(await code(await pay("norgister_a", body), 409)).toBe("REGISTER_REQUIRED");
    expect(await code(await pay("cashier_a", body, null), 422)).toBe("VALIDATION");
    for (const [customerId, status] of [
      [walkIn, 422],
      [supplierOnly, 422],
      [customers.b, 422],
    ] as const) {
      const res = await pay("cashier_a", { ...body, customerId });
      expect(await code(res.clone(), status)).toBe("VALIDATION");
      expect(await paths(res)).toEqual(["customerId"]);
    }
    for (const amount of ["0", "-5", "abc", "1.234"]) {
      const res = await pay("cashier_a", { ...body, amount });
      expect(await paths(res), amount).toEqual(["amount"]);
    }
    for (const method of ["advance", "return_credit", "gold"]) {
      expect(await paths(await pay("cashier_a", { ...body, method })), method).toEqual(["method"]);
    }
    expect(await books()).toEqual(before);
  });

  it("pays due sales oldest first, keeps the rest as advance, and counts the cash once", async () => {
    const first = await creditSale("cashier_a", customers.rahim, 10); // ৳100
    const second = await creditSale("cashier_a", customers.rahim, 5); // ৳50
    expect(await balances("cashier_a", customers.rahim)).toEqual({ due: 15000, advance: 0 });
    const drawer = await expected("cashier2_a");

    // ৳120 by cashier2: all of the first sale, ৳20 of the second.
    const small = await paid("cashier2_a", {
      customerId: customers.rahim,
      amount: "120",
      method: "cash",
      note: "Paid at the counter",
    });
    expect(small.refNo).toMatch(/^CP\d{4}\/0001$/);
    expect(small.paid).toEqual([
      { saleId: first.id, invoiceNo: first.invoiceNo, amount: 10000 },
      { saleId: second.id, invoiceNo: second.invoiceNo, amount: 2000 },
    ]);
    expect(small.toAdvance).toBe(0);
    expect(small).toMatchObject({ due: 3000, advance: 0 });

    // ৳100 more: ৳30 for the second sale, ৳70 kept as advance.
    const big = await paid("cashier2_a", {
      customerId: customers.rahim,
      amount: "100",
      method: "cash",
    });
    expect(big.refNo).toMatch(/\/0002$/);
    expect(big.paid).toEqual([{ saleId: second.id, invoiceNo: second.invoiceNo, amount: 3000 }]);
    expect(big).toMatchObject({ toAdvance: 7000, due: 0, advance: 7000 });

    // The drawer of the register that received it grows by ৳220 once.
    const after = await expected("cashier2_a");
    expect(after.expectedCash - drawer.expectedCash).toBe(22000);
    expect(after.cashReceipts).toBe(22000);
    // The seller's register is not touched by money taken elsewhere.
    const seller = await registerPayments(
      await ctxOf("cashier_a"),
      (await expected("cashier_a")).id,
    );
    expect(seller.received).toBe(0);
    expect(seller.creditSales).toBe(15000);
    const receiver = await registerPayments(await ctxOf("cashier2_a"), after.id);
    expect(receiver.receipts.find((r) => r.method === "cash")!.amount).toBe(22000);
    expect(receiver.received).toBe(22000);
    expect(receiver.methods.find((m) => m.method === "cash")!.amount).toBe(0);

    // The sale shows the later payments with their receipt; its receipt print does not change.
    const view = await getSale("cashier_a", second.id);
    expect(view.paid).toBe(5000);
    expect(view.due).toBe(0);
    expect(view.payments.map((p) => [p.amount, p.receiptRef, p.atSale])).toEqual([
      [2000, small.refNo, false],
      [3000, big.refNo, false],
    ]);
    const audit = await sql<
      { action: string; data: { toAdvance: number } }[]
    >`select action, data from audit_event where entity_id = ${big.id}`;
    expect(audit).toEqual([
      expect.objectContaining({
        action: "customer_payment.received",
        data: expect.objectContaining({ toAdvance: 7000 }),
      }),
    ]);
  });

  it("Add payment pays one sale only, never more than its due, only a sale one may open", async () => {
    const older = await creditSale("cashier_a", customers.karim, 3); // ৳30
    const newer = await creditSale("cashier_a", customers.karim, 4); // ৳40
    const before = await books();
    let res = await pay("cashier_a", {
      customerId: customers.karim,
      saleId: newer.id,
      amount: "40.01",
      method: "card",
    });
    expect(await code(res.clone(), 422)).toBe("VALIDATION");
    expect(await paths(res)).toEqual(["amount"]);
    res = await pay("cashier_a", {
      customerId: customers.rahim,
      saleId: newer.id,
      amount: "10",
      method: "card",
    });
    expect(await paths(res)).toEqual(["saleId"]);
    // cashier2 did not sell it and has no sales.view: the sale does not exist for them.
    expect(
      await code(
        await pay("cashier2_a", {
          customerId: customers.karim,
          saleId: newer.id,
          amount: "10",
          method: "card",
        }),
        404,
      ),
    ).toBe("NOT_FOUND");
    expect(await books()).toEqual(before);

    // The newer sale is paid first because it was named, by card: no cash in the drawer.
    const drawer = await expected("manager_a");
    const r = await paid("manager_a", {
      customerId: customers.karim,
      saleId: newer.id,
      amount: "40",
      method: "card",
      reference: "SLIP-7",
    });
    expect(r.paid).toEqual([{ saleId: newer.id, invoiceNo: newer.invoiceNo, amount: 4000 }]);
    expect(r).toMatchObject({ toAdvance: 0, due: 3000, advance: 0 });
    expect((await expected("manager_a")).expectedCash).toBe(drawer.expectedCash);
    const reg = await registerPayments(await ctxOf("manager_a"), drawer.id);
    expect(reg.receipts.find((x) => x.method === "card")!.amount).toBe(4000);
    expect(
      await code(
        await pay("manager_a", {
          customerId: customers.karim,
          saleId: newer.id,
          amount: "1",
          method: "cash",
        }),
        409,
      ),
    ).toBe("SALE_PAID");
    expect((await getSale("manager_a", older.id)).due).toBe(3000);
  });

  it("replays the same key, refuses a key used for another payment, and a double click pays once", async () => {
    const key = newKey();
    const body = { customerId: customers.salma, amount: "25", method: "cash" };
    const [a, b] = await Promise.all([pay("cashier_a", body, key), pay("cashier_a", body, key)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 201]);
    const [ra, rb] = (await Promise.all([a.json(), b.json()])) as CustomerPaymentResult[];
    expect(ra!.refNo).toBe(rb!.refNo);
    expect(await code(await pay("cashier_a", { ...body, amount: "26" }, key), 409)).toBe(
      "IDEMPOTENCY_KEY_REUSED",
    );
    expect(await balances("cashier_a", customers.salma)).toEqual({ due: 0, advance: 2500 });
  });

  it("spends the advance at the POS oldest first, never more than the balance, and two sales cannot spend it twice", async () => {
    // Salma has ৳25 advance (previous test); add ৳30 more in a second receipt.
    const second = await paid("cashier_a", {
      customerId: customers.salma,
      amount: "30",
      method: "bkash",
    });
    expect(second.advance).toBe(5500);
    const before = await books();
    // More than the balance: refused, nothing written.
    let res = await sell("cashier_a", {
      customerId: customers.salma,
      lines: [{ productId: products.ten, quantity: "6" }],
      payments: [{ method: "advance", amount: "60" }],
    });
    expect(await code(res.clone(), 422)).toBe("VALIDATION");
    expect(await paths(res)).toEqual(["payments.0.amount"]);
    // The Walk-in Customer has no advance.
    res = await sell("cashier_a", {
      lines: [{ productId: products.ten, quantity: "1" }],
      payments: [{ method: "advance", amount: "10" }],
    });
    expect(await paths(res)).toEqual(["payments.0.amount"]);
    // Twice in one sale.
    res = await sell("cashier_a", {
      customerId: customers.salma,
      lines: [{ productId: products.ten, quantity: "2" }],
      payments: [
        { method: "advance", amount: "10" },
        { method: "advance", amount: "10" },
      ],
    });
    expect(await paths(res)).toEqual(["payments"]);
    expect(await books()).toEqual(before);

    // ৳40 sale: ৳30 from advance (all of the first receipt ৳25 + ৳5 of the second), ৳10 cash.
    const drawer = await expected("cashier_a");
    const s = await sold("cashier_a", {
      customerId: customers.salma,
      lines: [{ productId: products.ten, quantity: "4" }],
      payments: [
        { method: "advance", amount: "30" },
        { method: "cash", amount: "20" },
      ],
    });
    expect(s.due).toBe(0);
    const view = await getSale("cashier_a", s.id);
    expect(
      view.payments
        .map((p) => [p.method, p.amount, p.atSale])
        .sort((x, y) => String(x).localeCompare(String(y))),
    ).toEqual(
      [
        ["advance", 2500, true],
        ["advance", 500, true],
        ["cash", 1000, true],
      ].sort((x, y) => String(x).localeCompare(String(y))),
    );
    expect(view.change).toBe(1000);
    // Only the ৳10 cash is new money in the drawer.
    expect((await expected("cashier_a")).expectedCash - drawer.expectedCash).toBe(1000);
    const reg = await registerPayments(await ctxOf("cashier_a"), drawer.id);
    expect(reg.methods.find((m) => m.method === "advance")!.amount).toBeGreaterThanOrEqual(3000);
    expect(await balances("cashier_a", customers.salma)).toEqual({ due: 0, advance: 2500 });

    // Race: two sales of ৳20 each with ৳25 advance left; one wins, the other is refused.
    const results = await Promise.all(
      ["cashier_a", "cashier2_a"].map((who) =>
        sell(who, {
          customerId: customers.salma,
          lines: [{ productId: products.ten, quantity: "2" }],
          payments: [{ method: "advance", amount: "20" }],
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await balances("cashier_a", customers.salma)).toEqual({ due: 0, advance: 500 });
  });

  it("the database keeps receipts unchanged and never lets one pay more than its amount or another customer's sale", async () => {
    const r = await paid("cashier_a", { customerId: customers.race, amount: "5", method: "cash" });
    await expect(sql`update customer_payment set amount = 1 where id = ${r.id}`).rejects.toThrow();
    await expect(sql`delete from customer_payment where id = ${r.id}`).rejects.toThrow();
    const other = await creditSale("cashier_a", customers.karim, 1);
    const ownSale = await creditSale("cashier_a", customers.race, 1);
    const [reg] = await sql<
      { id: string; organization_id: string; created_by: string }[]
    >`select register_id id, organization_id, created_by from customer_payment where id = ${r.id}`;
    const insert = (saleId: string, amount: number) =>
      sql.begin(async (tx) => {
        await tx`insert into sale_payment (organization_id, sale_id, register_id, method, amount, paid_on, customer_payment_id, created_by)
          values (${reg!.organization_id}, ${saleId}, ${reg!.id}, 'cash', ${amount}, current_date, ${r.id}, ${reg!.created_by})`;
      });
    await expect(insert(other.id, 100)).rejects.toThrow(
      /customer_payment_own_sales|another customer/,
    );
    await expect(insert(ownSale.id, 600)).rejects.toThrow();
    await expect(
      sql.begin(async (tx) => {
        await tx`insert into sale_payment (organization_id, sale_id, register_id, method, amount, paid_on, customer_payment_id, created_by)
          values (${reg!.organization_id}, ${ownSale.id}, ${reg!.id}, 'advance', 100, current_date, null, ${reg!.created_by})`;
      }),
    ).rejects.toThrow(/sale_payment_advance_has_source/);
    expect(await balances("cashier_a", customers.race)).toEqual({ due: 1000, advance: 500 });
  });

  it("a failure after the first sale is paid rolls the whole payment back", async () => {
    await creditSale("cashier_a", customers.race, 2);
    const before = await books();
    await sql.unsafe(`
      create function test_fail_audit() returns trigger as $$
      begin raise exception 'forced failure'; end; $$ language plpgsql;
      create trigger test_fail_audit before insert on audit_event
        for each row execute function test_fail_audit();`);
    try {
      expect(
        (await pay("cashier_a", { customerId: customers.race, amount: "40", method: "cash" }))
          .status,
      ).toBe(500);
    } finally {
      await sql.unsafe(
        "drop trigger test_fail_audit on audit_event; drop function test_fail_audit();",
      );
    }
    expect(await books()).toEqual(before);
    const ok = await paid("cashier_a", {
      customerId: customers.race,
      amount: "40",
      method: "cash",
    });
    expect(ok.paid.map((p) => p.amount)).toEqual([1000, 2000]);
    expect(ok).toMatchObject({ toAdvance: 1000, due: 0, advance: 1500 });
  });

  it("the customers list shows due and advance; another business sees nothing of it", async () => {
    const res = await listContactsRoute(
      req("GET", "/api/v1/contacts?side=customer&pageSize=50", { who: "viewer_a" }),
      noParams,
    );
    expect(res.status).toBe(200);
    const items = ((await res.json()) as { items: { id: string; due: number; advance: number }[] })
      .items;
    expect(items.find((c) => c.id === customers.salma)).toMatchObject({ due: 0, advance: 500 });
    expect(items.find((c) => c.id === customers.karim)).toMatchObject({ due: 4000, advance: 0 });
    const resB = await listContactsRoute(
      req("GET", "/api/v1/contacts?side=customer&pageSize=50", { who: "owner_b" }),
      noParams,
    );
    const itemsB = (
      (await resB.json()) as { items: { id: string; due: number; advance: number }[] }
    ).items;
    expect(itemsB.map((c) => c.id)).not.toContain(customers.salma);
    expect(itemsB.find((c) => c.id === customers.b)).toMatchObject({ due: 0, advance: 0 });
  });
});
