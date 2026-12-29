import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getContact, PATCH as patchContact } from "@/app/api/v1/contacts/[id]/route";
import { POST as postContact } from "@/app/api/v1/contacts/route";
import { POST as postOpening } from "@/app/api/v1/products/[id]/opening-stock/route";
import { POST as postProduct } from "@/app/api/v1/products/route";
import { GET as getReturnable } from "@/app/api/v1/purchases/[id]/returnable/route";
import { GET as getPurchase } from "@/app/api/v1/purchases/[id]/route";
import { POST as postPurchase } from "@/app/api/v1/purchases/route";
import { POST as postOpen } from "@/app/api/v1/registers/route";
import { GET as cartRoute } from "@/app/api/v1/sale-drafts/[id]/cart/route";
import { POST as postDraft } from "@/app/api/v1/sale-drafts/route";
import { GET as getReturnForm } from "@/app/api/v1/sales/[id]/returns/route";
import { GET as getSale } from "@/app/api/v1/sales/[id]/route";
import { POST as postSale } from "@/app/api/v1/sales/route";
import { PATCH as patchBarcode } from "@/app/api/v1/settings/barcode/route";
import { PATCH as patchBranch } from "@/app/api/v1/settings/branches/[id]/route";
import { POST as branchStatus } from "@/app/api/v1/settings/branches/[id]/status/route";
import { GET as exportBranches } from "@/app/api/v1/settings/branches/export/route";
import { GET as listBranches, POST as postBranch } from "@/app/api/v1/settings/branches/route";
import { GET as getBusiness, PATCH as patchBusiness } from "@/app/api/v1/settings/business/route";
import { PATCH as patchLabels } from "@/app/api/v1/settings/field-labels/route";
import {
  DELETE as deleteLayout,
  PATCH as patchLayout,
} from "@/app/api/v1/settings/invoice-layouts/[id]/route";
import {
  GET as listLayouts,
  POST as postLayout,
} from "@/app/api/v1/settings/invoice-layouts/route";
import { DELETE as deleteSticker } from "@/app/api/v1/settings/label-layouts/[id]/route";
import { POST as postSticker } from "@/app/api/v1/settings/label-layouts/route";
import { DELETE as deletePrinter } from "@/app/api/v1/settings/receipt-printers/[id]/route";
import {
  GET as listPrinters,
  POST as postPrinter,
} from "@/app/api/v1/settings/receipt-printers/route";
import {
  DELETE as deleteTax,
  GET as getTax,
  PATCH as patchTax,
} from "@/app/api/v1/settings/tax-rates/[id]/route";
import { GET as exportTax } from "@/app/api/v1/settings/tax-rates/export/route";
import { GET as listTax, POST as postTax } from "@/app/api/v1/settings/tax-rates/route";
import { GET as getExpiry } from "@/app/api/v1/stock/expiry/route";
import { POST as postUnit } from "@/app/api/v1/units/route";
import { businessDate } from "@/lib/dates";
import { createStaff } from "@/server/auth/staff";
import { branch } from "@/server/db/schema";
import { labelSetup } from "@/server/domain/label-layouts";
import { ensureOrganization } from "@/server/domain/organization";
import { receiptSetup } from "@/server/domain/receipt-setup";
import type { SaleView } from "@/server/domain/sales";
import { authPost, cookieFrom, freshIp } from "../support/auth-http";
import { openTestDb, resetTestDatabase } from "../support/db";

// D99-D103: settings, and tax, shipping and rounding on documents.
const { sql, db } = openTestDb();
const LOGIN = ["Settings", "Pass", "2026"].join("-");
const ORIGIN = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
const TODAY = businessDate(new Date());
const day = (offset: number) =>
  new Date(Date.parse(`${TODAY}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const cookies: Record<string, string> = {};
const branches: Record<string, string> = {};
const ids: Record<string, string> = {};
let orgA = "";
let seq = 0;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers of many different routes
type Json = any;
type Handler<P> = (r: Request, p: { params: Promise<P> }) => Promise<Response>;

function request(method: string, path: string, who: string | null, body?: unknown) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin: ORIGIN,
    "idempotency-key": `settings-test-${String(++seq).padStart(6, "0")}`,
  };
  if (who) headers.cookie = cookies[who]!;
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const call = (
  handler: Handler<Record<string, string>>,
  method: string,
  who: string | null,
  body?: unknown,
  query = "",
) => handler(request(method, `/api/v1/x${query}`, who, body), { params: Promise.resolve({}) });
const callId = (
  handler: Handler<{ id: string }>,
  method: string,
  who: string | null,
  id: string,
  body?: unknown,
) => handler(request(method, `/api/v1/x/${id}`, who, body), { params: Promise.resolve({ id }) });
const ok = async (res: Response, status = 200): Promise<Json> => {
  expect(res.status, await res.clone().text()).toBe(status);
  return status === 204 ? null : res.json();
};
const fails = async (res: Response, status: number, code?: string): Promise<Json> => {
  expect(res.status, await res.clone().text()).toBe(status);
  const { error } = (await res.json()) as { error: Json };
  if (code) expect(error.code).toBe(code);
  return error;
};
const business = async (who = "owner_a"): Promise<Json> => ok(await call(getBusiness, "GET", who));
const businessBody = async (over: object = {}) => {
  const b = await business();
  return {
    name: b.name,
    nameBn: b.nameBn ?? "",
    address: b.address ?? "",
    phone: b.phone ?? "",
    email: b.email ?? "",
    website: b.website ?? "",
    taxNumber: b.taxNumber ?? "",
    licenseNo: b.licenseNo ?? "",
    expiryAlertDays: String(b.expiryAlertDays),
    roundTo: String(b.roundTo),
    defaultTaxId: b.defaultTaxId ?? "",
    expectedUpdatedAt: b.updatedAt,
    ...over,
  };
};
const setBusiness = async (over: object) =>
  ok(await call(patchBusiness, "PATCH", "owner_a", await businessBody(over)));
const actions = async () =>
  (await sql<{ action: string }[]>`select action from audit_event order by created_at, id`).map(
    (r) => r.action,
  );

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
  for (const [username, org, roleName] of [
    ["owner_a", orgA, "Owner"],
    ["manager_a", orgA, "Manager"],
    ["cashier_a", orgA, "Cashier"],
    ["owner_b", orgB, "Owner"],
  ] as const) {
    await createStaff({
      organizationId: org,
      name: username,
      email: `${username}@example.test`,
      username,
      password: LOGIN,
      roleName,
      allBranches: true,
    });
    cookies[username] = cookieFrom(
      await authPost("/sign-in/username", { username, password: LOGIN }, { ip: freshIp() }),
    );
  }
  const unit = await ok(
    await call(postUnit, "POST", "owner_a", {
      name: "Tablet",
      shortName: "Tab",
      allowDecimal: false,
    }),
    201,
  );
  ids.unit = unit.id;
  const p = await ok(
    await call(postProduct, "POST", "owner_a", {
      name: "Napa",
      barcodeType: "c128",
      unitId: unit.id,
      purchasePrice: "5.00",
      sellingPrice: "10.00",
      packs: [],
      barcodes: [],
    }),
    201,
  );
  ids.napa = p.id;
  await ok(
    await callId(postOpening, "POST", "owner_a", p.id, {
      branchId: branches.A1,
      lines: [
        { quantity: "100", unitCost: "5.00", lotNumber: "L1", expiryDate: day(200) },
        { quantity: "5", unitCost: "5.00", lotNumber: "L2", expiryDate: day(300) },
      ],
    }),
    201,
  );
  const supplier = await ok(
    await call(postContact, "POST", "owner_a", {
      type: "supplier",
      kind: "business",
      businessName: "Square",
      mobile: "01712345678",
    }),
    201,
  );
  ids.supplier = supplier.id;
  for (const who of ["owner_a", "cashier_a"]) {
    await ok(
      await call(postOpen, "POST", who, { branchId: branches.A1, openingCash: "1000" }),
      201,
    );
  }
});
afterAll(async () => {
  await sql.end();
});

describe("who may change settings", () => {
  it("every business has exactly one settings row from the start", async () => {
    const [n] = await sql`select count(*)::int n, count(distinct organization_id)::int o
      from business_setting`;
    expect(n).toMatchObject({ n: 2, o: 2 });
    expect(await business()).toMatchObject({ expiryAlertDays: 90, roundTo: 0, defaultTaxId: null });
  });

  it("needs a sign-in and the permission; the built-in Manager does not have it", async () => {
    for (const handler of [getBusiness, listTax, listLayouts, listPrinters, listBranches]) {
      await fails(await call(handler, "GET", null), 401);
      await fails(await call(handler, "GET", "cashier_a"), 403);
      await fails(await call(handler, "GET", "manager_a"), 403);
    }
    await fails(await call(patchBusiness, "PATCH", "manager_a", {}), 403);
    await fails(await call(postTax, "POST", "manager_a", {}), 403);
    await fails(await call(postBranch, "POST", "manager_a", {}), 403);
    await fails(await callId(branchStatus, "POST", "manager_a", branches.A2!, {}), 403);
  });
});

describe("tax rates", () => {
  it("adds, lists, searches and exports a rate", async () => {
    const vat = await ok(
      await call(postTax, "POST", "owner_a", { name: "VAT", ratePercent: "7.5" }),
      201,
    );
    expect(vat).toMatchObject({ name: "VAT", rateBp: 750, isActive: true, isDefault: false });
    ids.vat = vat.id;
    const zero = await ok(
      await call(postTax, "POST", "owner_a", { name: "Luxury", ratePercent: "15" }),
      201,
    );
    ids.luxury = zero.id;
    const found = await ok(await call(listTax, "GET", "owner_a", undefined, "?q=va"));
    expect(found.items.map((i: Json) => i.name)).toEqual(["VAT"]);
    const csv = await (await call(exportTax, "GET", "owner_a", undefined, "?format=csv")).text();
    expect(csv).toContain("VAT,7.5,Yes,No");
  });

  it("refuses a taken name, a missing name and a rate above 100", async () => {
    await fails(
      await call(postTax, "POST", "owner_a", { name: "vat", ratePercent: "1" }),
      409,
      "NAME_TAKEN",
    );
    const e = await fails(
      await call(postTax, "POST", "owner_a", { name: " ", ratePercent: "101" }),
      422,
    );
    expect(e.details.map((d: Json) => d.path).sort()).toEqual(["name", "ratePercent"]);
  });

  it("another business neither sees nor changes it", async () => {
    await fails(await callId(getTax, "GET", "owner_b", ids.vat!), 404);
    await fails(await callId(deleteTax, "DELETE", "owner_b", ids.vat!), 404);
    const b = await business("owner_b");
    const body = { ...(await businessBody()), name: "B", expectedUpdatedAt: b.updatedAt };
    const e = await fails(
      await call(patchBusiness, "PATCH", "owner_b", { ...body, defaultTaxId: ids.vat }),
      422,
    );
    expect(e.details[0].path).toBe("defaultTaxId");
  });

  it("the default tax can be neither turned off nor deleted", async () => {
    await setBusiness({ defaultTaxId: ids.vat });
    const vat = await ok(await callId(getTax, "GET", "owner_a", ids.vat!));
    expect(vat.isDefault).toBe(true);
    await fails(
      await callId(patchTax, "PATCH", "owner_a", ids.vat!, {
        name: "VAT",
        ratePercent: "7.5",
        isActive: false,
        expectedUpdatedAt: vat.updatedAt,
      }),
      409,
      "TAX_IS_DEFAULT",
    );
    await fails(await callId(deleteTax, "DELETE", "owner_a", ids.vat!), 409, "TAX_IS_DEFAULT");
  });

  it("an old copy of the form cannot overwrite a newer change", async () => {
    const was = await ok(await callId(getTax, "GET", "owner_a", ids.luxury!));
    const body = { name: "Luxury", ratePercent: "20", expectedUpdatedAt: was.updatedAt };
    const now = await ok(await callId(patchTax, "PATCH", "owner_a", ids.luxury!, body));
    expect(now.rateBp).toBe(2000);
    await fails(await callId(patchTax, "PATCH", "owner_a", ids.luxury!, body), 409, "STALE");
  });
});

describe("a sale with tax, shipping and rounding", () => {
  const cart = (over: object = {}) => ({
    lines: [{ productId: ids.napa, quantity: "3" }],
    payments: [{ method: "cash", amount: "500" }],
    ...over,
  });
  const sell = (who: string, over: object = {}) => call(postSale, "POST", who, cart(over));
  const sold = async (who: string, over: object = {}): Promise<SaleView> => {
    const { id } = await ok(await sell(who, over), 201);
    return ok(await callId(getSale, "GET", "owner_a", id));
  };

  it("applies the default tax and the rounding by itself, and shipping as typed", async () => {
    await setBusiness({ roundTo: "100" });
    const s = await sold("cashier_a", { shippingAmount: "60", shippingNote: "Dhanmondi" });
    // 30.00 + 2.25 + 60.00 = 92.25 → 92.00.
    expect(s).toMatchObject({
      subtotal: 3000,
      taxName: "VAT",
      taxRateBp: 750,
      taxAmount: 225,
      shippingAmount: 6000,
      shippingNote: "Dhanmondi",
      roundOff: -25,
      total: 9200,
      paid: 9200,
      change: 50000 - 9200,
      due: 0,
    });
    ids.sale = s.id;
  });

  it("another tax, or none, needs the right to change prices", async () => {
    await fails(await sell("cashier_a", { taxRateId: null }), 403, "TAX_NOT_ALLOWED");
    await fails(await sell("cashier_a", { taxRateId: ids.luxury }), 403, "TAX_NOT_ALLOWED");
    // The default, said out loud, is fine.
    expect((await sold("cashier_a", { taxRateId: ids.vat })).taxRateBp).toBe(750);
    expect(await sold("owner_a", { taxRateId: null })).toMatchObject({
      taxName: null,
      taxAmount: 0,
      total: 3000,
    });
    expect((await sold("owner_a", { taxRateId: ids.luxury })).taxAmount).toBe(600);
  });

  it("refuses an unknown tax and shipping that is not an amount", async () => {
    await fails(await sell("owner_a", { taxRateId: branches.A1 }), 422);
    await fails(await sell("owner_a", { shippingAmount: "-1" }), 422);
    await fails(await sell("owner_a", { shippingAmount: "1.234" }), 422);
  });

  it("a changed rate leaves the old invoice alone, and a used tax cannot be deleted", async () => {
    const t = await ok(await callId(getTax, "GET", "owner_a", ids.vat!));
    await ok(
      await callId(patchTax, "PATCH", "owner_a", ids.vat!, {
        name: "VAT new",
        ratePercent: "10",
        expectedUpdatedAt: t.updatedAt,
      }),
    );
    expect(await ok(await callId(getSale, "GET", "owner_a", ids.sale!))).toMatchObject({
      taxName: "VAT",
      taxRateBp: 750,
      total: 9200,
    });
    await fails(await callId(deleteTax, "DELETE", "owner_a", ids.luxury!), 409, "TAX_IN_USE");
  });

  it("a full return is worth the invoice without its shipping", async () => {
    const form = await ok(await callId(getReturnForm, "GET", "owner_a", ids.sale!));
    const nets = JSON.stringify(form);
    // 30.00 + 2.25 − 0.25 = 32.00.
    expect(nets).toContain('"net":3200');
  });

  it("the database itself refuses a total that does not add up", async () => {
    const [c] = await sql`select pg_get_constraintdef(oid) def from pg_constraint
      where conname = 'sale_totals'`;
    expect(c!.def).toContain("tax_amount");
  });

  it("a saved cart keeps its charges; a cashier gets the default tax back", async () => {
    const body = {
      kind: "suspended",
      lines: [{ productId: ids.napa, quantity: "1" }],
      taxRateId: ids.luxury,
      shippingAmount: "40",
      shippingNote: "Rickshaw",
    };
    const d = await ok(await call(postDraft, "POST", "owner_a", body), 201);
    // 10.00 + 2.00 + 40.00.
    expect(d.total).toBe(5200);
    const mine = await ok(await callId(cartRoute, "GET", "owner_a", d.id));
    expect(mine.draft).toMatchObject({
      taxRateId: ids.luxury,
      shippingAmount: 4000,
      shippingNote: "Rickshaw",
    });
    await fails(
      await call(postDraft, "POST", "cashier_a", { ...body, taxRateId: ids.luxury }),
      403,
      "TAX_NOT_ALLOWED",
    );
  });
});

describe("a purchase with tax, shipping and rounding", () => {
  it("puts them into the cost of the stock; a return leaves shipping out", async () => {
    const { id } = await ok(
      await call(postPurchase, "POST", "owner_a", {
        branchId: branches.A1,
        supplierId: ids.supplier,
        referenceNo: "",
        purchaseDate: TODAY,
        status: "received",
        payTermValue: "",
        payTermUnit: "",
        discount: { type: "none", value: "" },
        note: "",
        taxRateId: ids.vat,
        shippingAmount: "20",
        shippingNote: "Van",
        roundOff: "-1",
        lines: [
          {
            productId: ids.napa,
            unitId: ids.unit,
            quantity: "10",
            unitCost: "10.00",
            lotNumber: "P1",
            noExpiry: true,
          },
        ],
      }),
      201,
    );
    const p = await ok(await callId(getPurchase, "GET", "owner_a", id));
    // 100 + 10 % + 20 − 1 = 129.
    expect(p).toMatchObject({
      taxName: "VAT new",
      taxAmount: 1000,
      shippingAmount: 2000,
      roundOff: -100,
      total: 12900,
      due: 12900,
    });
    const [b] = await sql`select unit_cost::int c from batch where lot_number = 'P1'`;
    expect(b!.c).toBe(1290);
    const r = await ok(await callId(getReturnable, "GET", "owner_a", id));
    expect(r.lines[0].net).toBe(10900);
  });

  it("refuses a rounding above ৳99.99 and one that is more than the total", async () => {
    const body = (roundOff: string) => ({
      branchId: branches.A1,
      supplierId: ids.supplier,
      purchaseDate: TODAY,
      status: "ordered",
      discount: { type: "none", value: "" },
      roundOff,
      lines: [
        { productId: ids.napa, unitId: ids.unit, quantity: "1", unitCost: "1.00", noExpiry: true },
      ],
    });
    for (const bad of ["100", "-1.01", "x"]) {
      const e = await fails(await call(postPurchase, "POST", "owner_a", body(bad)), 422);
      expect(e.details[0].path).toBe("roundOff");
    }
  });
});

describe("business settings", () => {
  it("saves the details and shows them on the receipt", async () => {
    const saved = await setBusiness({
      name: "A Pharmacy",
      nameBn: "এ ফার্মেসি",
      phone: "01712-345678",
      email: "SHOP@Example.test",
      website: "shop.com.bd",
      taxNumber: "BIN-1",
      licenseNo: "DL-9",
      address: "Dhanmondi",
    });
    expect(saved).toMatchObject({
      name: "A Pharmacy",
      phone: "01712345678",
      email: "shop@example.test",
    });
    const r = await receiptSetup(orgA, branches.A1!);
    expect(r.business).toMatchObject({ taxNumber: "BIN-1", licenseNo: "DL-9" });
    expect(r.printer).toBeNull();
    const [a] = await sql`select data from audit_event
      where action = 'settings.business_updated' order by created_at desc limit 1`;
    expect(a!.data.fields).toContain("licenseNo");
    expect(a!.data.fields).not.toContain("roundTo");
  });

  it("reports every wrong field and refuses an old copy", async () => {
    const e = await fails(
      await call(
        patchBusiness,
        "PATCH",
        "owner_a",
        await businessBody({
          name: "",
          phone: "123",
          email: "x",
          website: "not a site",
          expiryAlertDays: "0",
          roundTo: "50",
        }),
      ),
      422,
    );
    expect(e.details.map((d: Json) => d.path).sort()).toEqual([
      "email",
      "expiryAlertDays",
      "name",
      "phone",
      "roundTo",
      "website",
    ]);
    const old = await businessBody();
    await ok(await call(patchBusiness, "PATCH", "owner_a", old));
    await fails(await call(patchBusiness, "PATCH", "owner_a", old), 409, "STALE");
  });

  it("the alert days decide what is expiring soon", async () => {
    const lots = async () =>
      (await ok(await call(getExpiry, "GET", "owner_a", undefined, "?view=soon"))).items.map(
        (i: Json) => [i.lotNumber, i.expiry],
      );
    expect(await lots()).toEqual([]);
    await setBusiness({ expiryAlertDays: "200" });
    expect(await lots()).toEqual([["L1", "soon"]]);
    await setBusiness({ expiryAlertDays: "300" });
    expect((await lots()).length).toBe(2);
  });
});

describe("invoice layouts", () => {
  const layout = (over: object = {}) => ({ name: "Plain", showWords: false, ...over });

  it("keeps one default, and a location can have its own", async () => {
    const one = await ok(
      await call(postLayout, "POST", "owner_a", layout({ isDefault: true, footerText: "Thanks" })),
      201,
    );
    const two = await ok(
      await call(postLayout, "POST", "owner_a", layout({ name: "Fancy", isDefault: true })),
      201,
    );
    const { items } = await ok(await call(listLayouts, "GET", "owner_a"));
    expect(items.map((i: Json) => [i.name, i.isDefault])).toEqual([
      ["Fancy", true],
      ["Plain", false],
    ]);
    const { items: locations } = await ok(
      await call(listBranches, "GET", "owner_a", undefined, "?q=A2"),
    );
    const b = locations[0];
    await ok(
      await callId(patchBranch, "PATCH", "owner_a", b.id, {
        code: "a2",
        name: "Second",
        invoiceLayoutId: one.id,
        expectedUpdatedAt: b.updatedAt,
      }),
    );
    expect((await receiptSetup(orgA, branches.A2!)).layout).toMatchObject({
      footerText: "Thanks",
      showWords: false,
    });
    expect((await receiptSetup(orgA, branches.A1!)).layout.footerText).toBeNull();
    await fails(await callId(deleteLayout, "DELETE", "owner_a", one.id), 409, "LAYOUT_IN_USE");
    await fails(await callId(deleteLayout, "DELETE", "owner_b", two.id), 404);
    await fails(
      await callId(patchLayout, "PATCH", "owner_a", two.id, {
        name: "plain",
        expectedUpdatedAt: two.updatedAt,
      }),
      409,
      "NAME_TAKEN",
    );
    const edited = await ok(
      await callId(patchLayout, "PATCH", "owner_a", two.id, {
        name: "Fancy",
        headerText: "Welcome",
        isDefault: false,
        expectedUpdatedAt: two.updatedAt,
      }),
    );
    expect(edited).toMatchObject({ headerText: "Welcome", isDefault: false });
    await ok(await callId(deleteLayout, "DELETE", "owner_a", two.id), 204);
  });
});

describe("sticker sizes and printers", () => {
  it("the preset must exist and cannot be deleted", async () => {
    const s = await ok(
      await call(postSticker, "POST", "owner_a", {
        name: "Small",
        kind: "roll",
        labelW: "30",
        labelH: "20",
      }),
      201,
    );
    const preset = async (defaultLabelLayout: string, who = "owner_a") =>
      call(patchBarcode, "PATCH", who, {
        defaultLabelLayout,
        expectedUpdatedAt: (await business(who)).updatedAt,
      });
    await fails(await preset(s.id, "owner_b"), 422);
    await ok(await preset(s.id));
    expect(await labelSetup(orgA)).toMatchObject({ preset: s.id, own: [{ name: "Small" }] });
    await fails(await callId(deleteSticker, "DELETE", "owner_a", s.id), 409, "LABEL_IS_DEFAULT");
    await ok(await preset("a4-65"));
    await ok(await callId(deleteSticker, "DELETE", "owner_a", s.id), 204);
  });

  it("a location has one default printer; another business's location is refused", async () => {
    const add = (over: object) =>
      call(postPrinter, "POST", "owner_a", {
        branchId: branches.A1,
        name: "Counter",
        paper: "80mm",
        isDefault: true,
        ...over,
      });
    await ok(await add({}), 201);
    const office = await ok(await add({ name: "Office", paper: "a4", autoPrint: true }), 201);
    await ok(await add({ branchId: branches.A2 }), 201);
    expect((await receiptSetup(orgA, branches.A1!)).printer).toEqual({
      name: "Office",
      paper: "a4",
      autoPrint: true,
    });
    await fails(await add({ name: "OFFICE" }), 409, "NAME_TAKEN");
    await fails(await add({ branchId: branches.B1 }), 403);
    expect((await ok(await call(listPrinters, "GET", "owner_b"))).total).toBe(0);
    await fails(await callId(deletePrinter, "DELETE", "owner_b", office.id), 404);
    await ok(await callId(deletePrinter, "DELETE", "owner_a", office.id), 204);
  });
});

describe("business locations", () => {
  const status = async (id: string, active: boolean) => {
    const { items } = await ok(
      await call(listBranches, "GET", "owner_a", undefined, "?pageSize=100"),
    );
    return callId(branchStatus, "POST", "owner_a", id, {
      active,
      expectedUpdatedAt: items.find((b: Json) => b.id === id).updatedAt,
    });
  };

  it("adds one with its own code", async () => {
    const b = await ok(
      await call(postBranch, "POST", "owner_a", {
        code: "ctg-1",
        name: "Chattogram",
        nameBn: "চট্টগ্রাম",
      }),
      201,
    );
    expect(b).toMatchObject({ code: "CTG-1", isActive: true });
    ids.ctg = b.id;
    await fails(
      await call(postBranch, "POST", "owner_a", { code: "Ctg-1", name: "x" }),
      409,
      "CODE_TAKEN",
    );
    await fails(await call(postBranch, "POST", "owner_a", { code: "a b", name: "x" }), 422);
    const csv = await (await call(exportBranches, "GET", "owner_a")).text();
    expect(csv).toContain("Chattogram");
    expect(csv).not.toContain("B1");
  });

  it("stays on while it has an open register or stock", async () => {
    await fails(await status(branches.A1!, false), 409, "REGISTER_OPEN");
    await ok(await status(ids.ctg!, false));
    // Nobody can choose it any more.
    await fails(
      await call(postPrinter, "POST", "owner_a", { branchId: ids.ctg, name: "x", paper: "a4" }),
      403,
    );
    await ok(await status(ids.ctg!, true));
    await ok(
      await callId(postOpening, "POST", "owner_a", ids.napa!, {
        branchId: ids.ctg,
        lines: [{ quantity: "1", unitCost: "5.00", lotNumber: "C", expiryDate: day(100) }],
      }),
      201,
    );
    await fails(await status(ids.ctg!, false), 409, "STOCK_LEFT");
  });

  it("the last active location stays, also when two are turned off at once", async () => {
    const extra = await sql<
      { id: string }[]
    >`insert into organization (name) values ('C') returning id`;
    const orgC = extra[0]!.id;
    const c = await ensureOrganization(db, {
      name: "C",
      branches: [
        { code: "C1", name: "C1" },
        { code: "C2", name: "C2" },
      ],
    });
    expect(c.id).toBe(orgC);
    await createStaff({
      organizationId: orgC,
      name: "owner_c",
      email: "owner_c@example.test",
      username: "owner_c",
      password: LOGIN,
      roleName: "Owner",
      allBranches: true,
    });
    cookies.owner_c = cookieFrom(
      await authPost(
        "/sign-in/username",
        { username: "owner_c", password: LOGIN },
        { ip: freshIp() },
      ),
    );
    const { items } = await ok(await call(listBranches, "GET", "owner_c"));
    const off = await Promise.all(
      items.map((b: Json) =>
        callId(branchStatus, "POST", "owner_c", b.id, {
          active: false,
          expectedUpdatedAt: b.updatedAt,
        }),
      ),
    );
    expect(off.map((r: Response) => r.status).sort()).toEqual([200, 409]);
  });
});

describe("extra fields", () => {
  it("appear once named, are kept when hidden, and are audited", async () => {
    const name = async (contact: object, product: object = {}) =>
      ok(
        await call(patchLabels, "PATCH", "owner_a", {
          contact,
          product,
          expectedUpdatedAt: (await business()).updatedAt,
        }),
      );
    const body = {
      type: "customer",
      kind: "individual",
      firstName: "Rahim",
      mobile: "01812345678",
    };
    const before = await ok(
      await call(postContact, "POST", "owner_a", { ...body, customFields: { c1: "ignored" } }),
      201,
    );
    expect(before.customFields).toEqual({});
    await name({ c1: "Area" });
    const save = async (customFields: object) => {
      const now = await ok(await callId(getContact, "GET", "owner_a", before.id));
      return ok(
        await callId(patchContact, "PATCH", "owner_a", before.id, {
          ...body,
          customFields,
          expectedUpdatedAt: now.updatedAt,
        }),
      );
    };
    expect((await save({ c1: " Mirpur ", c2: "no name" })).customFields).toEqual({ c1: "Mirpur" });
    await name({});
    expect((await save({ c1: "" })).customFields).toEqual({ c1: "Mirpur" });
    const [a] = await sql`select data from audit_event
      where action = 'contact.updated' order by created_at limit 1`;
    expect(a!.data.fields).toEqual(["customFields"]);
  });
});

it("writes a log entry for every kind of change", async () => {
  expect(new Set(await actions())).toEqual(
    new Set([
      ...(await actions()).filter(
        (x) => !/^(tax|settings|invoice_l|label_l|receipt_p|branch)/.test(x),
      ),
      "tax_rate.created",
      "tax_rate.updated",
      "settings.business_updated",
      "settings.default_label_updated",
      "settings.field_labels_updated",
      "invoice_layout.created",
      "invoice_layout.updated",
      "invoice_layout.deleted",
      "label_layout.created",
      "label_layout.deleted",
      "receipt_printer.created",
      "receipt_printer.deleted",
      "branch.created",
      "branch.updated",
      "branch.deactivated",
      "branch.activated",
    ]),
  );
});
