import { describe, expect, it } from "vitest";
import { chargeFigures, MAX_ROUND_OFF, MAX_SHIPPING } from "@/lib/charges";
import { mergeCustomFields, namedFields } from "@/lib/custom-fields";
import {
  customLabelLayout,
  findLabelLayout,
  labelRequestQuery,
  parseLabelRequest,
} from "@/lib/labels";
import {
  cartFigures,
  cartTax,
  emptyCart,
  saleBody,
  type Cart,
  type CartCharges,
} from "@/lib/pos-cart";
import { purchaseTotals, spread } from "@/lib/purchases";
import { lineNets } from "@/lib/sale-returns";
import { saleTotals } from "@/lib/sales";
import { FieldLabelsInput, LabelLayoutInput } from "@/lib/validation/settings";

const none = { type: "none", value: 0 } as const;

describe("charges of a document (D100)", () => {
  it("taxes the goods only, then adds shipping", () => {
    // 7.5 % of 100.00 = 7.50; shipping is not taxed.
    expect(chargeFigures(10000, { taxRateBp: 750, shippingAmount: 6000 })).toEqual({
      taxAmount: 750,
      shippingAmount: 6000,
      roundOff: 0,
      total: 16750,
    });
    expect(chargeFigures(5, { taxRateBp: 1000, shippingAmount: 0 }).taxAmount).toBe(1); // 0.5 → 1
  });

  it("rounds the total to the taka or to five, half up", () => {
    const at = (goods: number, roundTo: number) => {
      const f = chargeFigures(goods, { taxRateBp: 0, shippingAmount: 0, roundTo });
      expect(goods + f.roundOff).toBe(f.total);
      return f.total;
    };
    expect([at(10049, 100), at(10050, 100), at(10051, 100), at(0, 100)]).toEqual([
      10000, 10100, 10100, 0,
    ]);
    expect([at(10249, 500), at(10250, 500), at(10500, 500)]).toEqual([10000, 10500, 10500]);
  });

  it("refuses shipping and rounding out of range, and a total below zero", () => {
    const c = (over: object) => () =>
      chargeFigures(100, { taxRateBp: 0, shippingAmount: 0, ...over });
    expect(c({ shippingAmount: -1 })).toThrow(/Shipping/);
    expect(c({ shippingAmount: MAX_SHIPPING + 1 })).toThrow(/Shipping/);
    expect(c({ roundOff: MAX_ROUND_OFF + 1 })).toThrow(/Round off/);
    expect(c({ roundOff: -101 })).toThrow(/more than the total/);
    expect(c({ roundOff: -100 })().total).toBe(0);
  });

  it("a sale is taxed after the line and invoice discounts", () => {
    const t = saleTotals(
      [
        {
          enteredQuantity: 10,
          packQuantity: 1,
          unitPrice: 1000,
          discount: { type: "percent", value: 1000 },
        },
      ],
      { type: "fixed", value: 1000 },
      { taxRateBp: 1500, shippingAmount: 5000, roundTo: 500 },
    );
    // 100 − 10 − 10 = 80; tax 12; shipping 50; 142 → 140.
    expect(t).toMatchObject({
      subtotal: 9000,
      discountAmount: 1000,
      taxAmount: 1200,
      shippingAmount: 5000,
      roundOff: -200,
      total: 14000,
    });
  });
});

describe("landed cost and returns (D101)", () => {
  const line = (enteredQuantity: number, unitCost: number) => ({
    enteredQuantity,
    packQuantity: 1,
    unitCost,
  });

  it("the stock costs what was paid for it, tax and shipping included", () => {
    const t = purchaseTotals([line(10, 1000), line(10, 3000)], none, {
      taxRateBp: 500,
      shippingAmount: 4000,
      roundOff: 0,
    });
    expect(t.total).toBe(40000 + 2000 + 4000);
    // Tax 5.00 / 15.00 and shipping 10.00 / 30.00, by value.
    expect(t.lines.map((l) => l.goodsNet)).toEqual([10500, 31500]);
    expect(t.lines.map((l) => l.stockUnitCost)).toEqual([1150, 3450]);
  });

  it("shipping of free goods is shared by quantity", () => {
    const t = purchaseTotals([line(1, 0), line(3, 0)], none, {
      taxRateBp: 0,
      shippingAmount: 4000,
    });
    expect(t.total).toBe(4000);
    expect(t.lines.map((l) => l.stockUnitCost)).toEqual([1000, 1000]);
    expect(t.lines.map((l) => l.goodsNet)).toEqual([0, 0]);
  });

  it("a full return gives back goods, tax and rounding to the poisha, not shipping", () => {
    for (let seed = 1; seed < 200; seed++) {
      const lines = [seed * 37, seed * 101, (seed * 7919) % 5000];
      const goods = lines.reduce((a, b) => a + b, 0);
      const discount = seed % goods;
      const f = chargeFigures(goods - discount, {
        taxRateBp: 750,
        shippingAmount: 6000,
        roundTo: 100,
      });
      const nets = lineNets(lines, discount, f.taxAmount + f.roundOff);
      expect(nets.reduce((a, b) => a + b, 0)).toBe(f.total - 6000);
      expect(Math.min(...nets)).toBeGreaterThanOrEqual(0);
    }
  });

  it("spread never takes a line below zero", () => {
    expect(spread(-500, [100, 200])).toEqual([0, 0]);
    expect(spread(500, [0, 0])).toEqual([0, 0]);
  });
});

describe("charges of the POS cart", () => {
  const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const charges: CartCharges = {
    taxRates: [
      { id: ID(1), name: "VAT", rateBp: 1500 },
      { id: ID(2), name: "Half", rateBp: 750 },
    ],
    defaultTaxId: ID(2),
    roundTo: 100,
  };
  const cart: Cart = {
    ...emptyCart({
      id: ID(9),
      name: "Walk-in Customer",
      code: "WALK-IN",
      mobile: null,
      isDefault: true,
      groupName: null,
      groupDiscountBp: 0,
      creditLimit: null,
      due: 0,
    }),
    lines: [
      {
        key: "k",
        product: {
          id: ID(3),
          name: "Napa",
          strength: null,
          sku: "N",
          unitId: ID(4),
          unitName: "Tablet",
          sellingPrice: 1000,
          packs: [],
          sellable: 9,
          expired: 0,
          nextExpiry: null,
        },
        unitId: ID(4),
        quantity: "1",
        price: null,
        discountType: "none",
        discountValue: "",
      },
    ],
  };

  it("starts with the default tax, takes another or none, and forgets one out of use", () => {
    expect(cartTax(cart, charges)?.name).toBe("Half");
    expect(cartTax({ ...cart, taxRateId: ID(1) }, charges)?.name).toBe("VAT");
    expect(cartTax({ ...cart, taxRateId: null }, charges)).toBeNull();
    expect(cartTax({ ...cart, taxRateId: ID(77) }, charges)?.name).toBe("Half");
    // 10.00 + 0.75 = 10.75 → 11.00.
    expect(cartFigures(cart, charges).totals).toMatchObject({
      taxAmount: 75,
      roundOff: 25,
      total: 1100,
    });
  });

  it("adds typed shipping and reports a wrong one", () => {
    expect(cartFigures({ ...cart, shipping: "60" }, charges).totals!.total).toBe(7100);
    const bad = cartFigures({ ...cart, shipping: "6o" }, charges);
    expect(bad.totals).toBeNull();
    expect(bad.errors.shipping).toBeTruthy();
  });

  it("names the tax in the request only when it was chosen", () => {
    const rows = [{ key: "c", method: "cash" as const, amount: "11", reference: "" }];
    const send = (c: Cart) => saleBody(c, rows, { note: "", staffNote: "" }, 1100);
    expect(send(cart)).not.toHaveProperty("taxRateId");
    expect(send({ ...cart, taxRateId: null })).toHaveProperty("taxRateId", null);
    expect(send({ ...cart, shipping: "60" })).toHaveProperty("shippingAmount", "60");
  });
});

describe("extra fields (D103)", () => {
  const labels = { product: { c1: "DAR No.", c3: "Shelf life" } };
  const fields = namedFields(labels, "product");

  it("uses only fields with a name", () => {
    expect(fields.map((f) => f.key)).toEqual(["c1", "c3"]);
    expect(namedFields(labels, "contact")).toEqual([]);
  });

  it("keeps what a hidden field held and ignores what was sent for it", () => {
    expect(
      mergeCustomFields({ c1: "a", c2: "old" }, { c1: " ", c2: "x", c3: " y " }, fields),
    ).toEqual({ c2: "old", c3: "y" });
    expect(mergeCustomFields({ c1: "a" }, undefined, fields)).toEqual({ c1: "a" });
  });

  it("refuses the same name twice on one record", () => {
    const at = new Date().toISOString();
    const r = FieldLabelsInput.safeParse({
      contact: { c1: "Area", c2: " area " },
      product: { c1: "Area" },
      expectedUpdatedAt: at,
    });
    expect(r.error!.issues.map((i) => i.path.join("."))).toEqual(["contact.c2"]);
  });
});

describe("own sticker sizes", () => {
  const sheet = {
    name: "Mine",
    kind: "sheet",
    labelW: "50.5",
    labelH: "30",
    cols: "4",
    rows: "9",
    marginTop: "",
    marginLeft: "1",
    gapX: "2",
    gapY: "0",
  };
  const own = [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Mine",
      layout: customLabelLayout(LabelLayoutInput.parse(sheet)),
    },
  ];

  it("reads millimetres as tenths and makes a printable layout", () => {
    expect(own[0]!.layout).toMatchObject({
      kind: "sheet",
      pageW: 210,
      labelW: 50.5,
      marginLeft: 1,
      gapX: 2,
      cols: 4,
    });
    const roll = customLabelLayout(
      LabelLayoutInput.parse({ name: "R", kind: "roll", labelW: "40", labelH: "20", cols: "9" }),
    );
    expect(roll).toMatchObject({ kind: "roll", pageW: 40, pageH: 20, cols: 1, rows: 1 });
  });

  it("refuses a grid wider or higher than A4", () => {
    const paths = (over: object) =>
      LabelLayoutInput.safeParse({ ...sheet, ...over }).error?.issues.map((i) => i.path.join("."));
    expect(paths({})).toBeUndefined();
    expect(paths({ cols: "5" })).toEqual(["cols"]);
    expect(paths({ rows: "10" })).toEqual(["rows"]);
    expect(paths({ labelW: "50.55" })).toEqual(["labelW"]);
  });

  it("starts with the preset, and falls back when a sticker is gone", () => {
    const setup = { own, preset: own[0]!.id };
    const first = parseLabelRequest({}, setup).request;
    expect(first.layout).toBe(own[0]!.id);
    expect(labelRequestQuery(first, setup.preset)).toBe("");
    const builtIn = parseLabelRequest({ layout: "roll-38x25" }, setup).request;
    expect(new URLSearchParams(labelRequestQuery(builtIn, setup.preset)).get("layout")).toBe(
      "roll-38x25",
    );
    expect(parseLabelRequest({ layout: own[0]!.id }).request.layout).toBe("roll-38x25");
    expect(findLabelLayout("nope", own)).toBeNull();
  });
});
