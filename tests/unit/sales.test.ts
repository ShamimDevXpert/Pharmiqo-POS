import { describe, expect, it } from "vitest";
import {
  allocateFefo,
  allocateFromBatch,
  discountAmount,
  fefoOrder,
  isSellable,
  saleReference,
  saleTotals,
  sellableQuantity,
  settle,
  withinDiscountLimit,
  type SellableBatch,
} from "@/lib/sales";
import { SaleInput } from "@/lib/validation/sales";

const none = { type: "none", value: 0 } as const;
const line = (
  enteredQuantity: number,
  unitPrice: number,
  discount: { type: "none" | "fixed" | "percent"; value: number } = none,
  packQuantity = 1,
) => ({ enteredQuantity, packQuantity, unitPrice, discount });

describe("sale totals (Q2, D60)", () => {
  it("fixture 1: 25 at ৳10.00 with 10 % off the line", () => {
    const t = saleTotals([line(25, 1000, { type: "percent", value: 1000 })], none);
    expect(t).toEqual({
      lines: [{ quantity: 25, gross: 25000, discountAmount: 2500, lineTotal: 22500 }],
      gross: 25000,
      lineDiscounts: 2500,
      subtotal: 22500,
      discountAmount: 0,
      taxAmount: 0,
      shippingAmount: 0,
      roundOff: 0,
      total: 22500,
    });
  });

  it("takes line discounts first, then the invoice discount off the sum of the lines", () => {
    const t = saleTotals(
      [
        line(3, 3333, { type: "percent", value: 1250 }),
        line(2, 10, { type: "fixed", value: 5 }, 10),
      ],
      { type: "percent", value: 500 },
    );
    // 3 × 33.33 = 99.99; 12.5 % = 12.49875 → 12.50. 20 × 0.10 = 2.00 − 0.05.
    expect(t.lines).toEqual([
      { quantity: 3, gross: 9999, discountAmount: 1250, lineTotal: 8749 },
      { quantity: 20, gross: 200, discountAmount: 5, lineTotal: 195 },
    ]);
    expect(t.subtotal).toBe(8944);
    // 5 % of 89.44 = 4.472 → 4.47
    expect(t.discountAmount).toBe(447);
    expect(t.total).toBe(8497);
    expect(t.gross).toBe(10199);
    expect(t.lineDiscounts).toBe(1255);
  });

  it("rounds a percentage half up to the poisha", () => {
    expect(discountAmount(5, { type: "percent", value: 1000 })).toBe(1); // 0.5 → 1
    expect(discountAmount(4, { type: "percent", value: 1000 })).toBe(0); // 0.4 → 0
    expect(discountAmount(1000, { type: "percent", value: 10000 })).toBe(1000);
    expect(discountAmount(1000, { type: "fixed", value: 1000 })).toBe(1000);
    expect(discountAmount(1000, none)).toBe(0);
  });

  it("refuses a discount above the amount and figures that are not whole", () => {
    expect(() => discountAmount(1000, { type: "fixed", value: 1001 })).toThrow(/more than/);
    expect(() => saleTotals([line(1, 1000, { type: "fixed", value: 1001 })], none)).toThrow(
      /more than/,
    );
    expect(() => saleTotals([line(1, 1000)], { type: "fixed", value: 1001 })).toThrow(/more than/);
    expect(() => saleTotals([], none)).toThrow(/at least one/);
    expect(() => saleTotals([line(0, 1000)], none)).toThrow(/Quantity/);
    expect(() => saleTotals([line(1.5, 1000)], none)).toThrow(/Quantity/);
    expect(() => saleTotals([line(1, -1)], none)).toThrow(/Price/);
    expect(() => saleTotals([line(1, 1_000_000_000)], none)).toThrow(/too large/);
    expect(() => saleTotals([line(100_000, 999_999_999)], none)).toThrow(/too large/);
    expect(() => discountAmount(1000, { type: "none", value: 5 })).toThrow(/not valid/);
  });

  it("a free line and a sale discounted to nothing are possible", () => {
    expect(saleTotals([line(2, 0)], none).total).toBe(0);
    expect(saleTotals([line(2, 500)], { type: "percent", value: 10000 }).total).toBe(0);
  });
});

describe("personal discount maximum (D60)", () => {
  it("allows exactly the maximum and nothing above it", () => {
    const fixed = (value: number) => ({ type: "fixed" as const, value });
    const percent = (value: number) => ({ type: "percent" as const, value });
    expect(withinDiscountLimit(fixed(2500), 25000, 1000)).toBe(true);
    expect(withinDiscountLimit(fixed(2501), 25000, 1000)).toBe(false);
    expect(withinDiscountLimit(fixed(0), 25000, 0)).toBe(true);
    expect(withinDiscountLimit(fixed(1), 25000, 0)).toBe(false);
    expect(withinDiscountLimit(fixed(25000), 25000, null)).toBe(true);
    expect(withinDiscountLimit(fixed(25000), 25000, 10000)).toBe(true);
    expect(withinDiscountLimit({ type: "none", value: 0 }, 25000, 0)).toBe(true);
    expect(withinDiscountLimit(percent(1000), 25000, 1000)).toBe(true);
    expect(withinDiscountLimit(percent(1001), 25000, 1000)).toBe(false);
    expect(withinDiscountLimit(percent(0), 25000, 0)).toBe(true);
    expect(withinDiscountLimit(percent(1), 25000, 0)).toBe(false);
    expect(withinDiscountLimit(percent(10000), 25000, null)).toBe(true);
  });

  it("judges a percentage as typed and a fixed amount by what it takes off", () => {
    // 10 % of ৳11.25 rounds up to ৳1.13: still the 10 % the seller is allowed.
    expect(withinDiscountLimit({ type: "percent", value: 1000 }, 1125, 1000)).toBe(true);
    // The same ৳1.13 typed as an amount is more than 10 %.
    expect(withinDiscountLimit({ type: "fixed", value: 113 }, 1125, 1000)).toBe(false);
    expect(withinDiscountLimit({ type: "fixed", value: 112 }, 1125, 1000)).toBe(true);
    // Large amounts do not overflow.
    expect(withinDiscountLimit({ type: "fixed", value: 9_999_999_999 }, 99_999_999_999, 1000)).toBe(
      true,
    );
    expect(
      withinDiscountLimit({ type: "fixed", value: 10_000_000_000 }, 99_999_999_999, 1000),
    ).toBe(false);
  });
});

describe("first expiry first out (D61, Q4)", () => {
  const TODAY = "2026-12-14";
  const shelf = (): SellableBatch[] => [
    { batchId: "b", expiryDate: "2027-03-14", createdAt: "2026-12-01T00:00:00Z", quantity: 30 },
    { batchId: "x", expiryDate: "2026-11-30", createdAt: "2026-10-01T00:00:00Z", quantity: 8 },
    { batchId: "a", expiryDate: "2027-01-13", createdAt: "2026-12-02T00:00:00Z", quantity: 20 },
  ];

  it("a batch is sellable until the day before its expiry date", () => {
    expect(isSellable("2026-12-15", TODAY)).toBe(true);
    expect(isSellable("2026-12-14", TODAY)).toBe(false);
    expect(isSellable("2026-12-13", TODAY)).toBe(false);
    expect(isSellable(null, TODAY)).toBe(true);
  });

  it("fixture 1: 25 units come from A (20) and then B (5); expired X is never touched", () => {
    const batches = shelf();
    expect(allocateFefo(batches, 25, TODAY)).toEqual([
      { batchId: "a", quantity: 20 },
      { batchId: "b", quantity: 5 },
    ]);
    expect(batches.map((b) => [b.batchId, b.quantity])).toEqual([
      ["b", 25],
      ["x", 8],
      ["a", 0],
    ]);
    // The next line of the same product continues with what is left.
    expect(allocateFefo(batches, 25, TODAY)).toEqual([{ batchId: "b", quantity: 25 }]);
    expect(allocateFefo(batches, 1, TODAY)).toBeNull();
  });

  it("takes nothing when the sellable stock is not enough", () => {
    const batches = shelf();
    expect(allocateFefo(batches, 51, TODAY)).toBeNull();
    expect(batches.map((b) => b.quantity)).toEqual([30, 8, 20]);
    expect(allocateFefo(batches, 50, TODAY)).toHaveLength(2);
    expect(sellableQuantity(shelf(), TODAY)).toEqual({ sellable: 50, expired: 8 });
    expect(allocateFefo([], 1, TODAY)).toBeNull();
    expect(() => allocateFefo(shelf(), 0, TODAY)).toThrow(/Quantity/);
  });

  it("orders by expiry, no expiry date last, then the older receipt, then the id", () => {
    const order = fefoOrder([
      { batchId: "n", expiryDate: null, createdAt: "2026-01-01T00:00:00Z", quantity: 1 },
      { batchId: "late", expiryDate: "2028-01-01", createdAt: "2026-01-01T00:00:00Z", quantity: 1 },
      { batchId: "z", expiryDate: "2027-01-01", createdAt: "2026-02-01T00:00:00Z", quantity: 1 },
      { batchId: "y", expiryDate: "2027-01-01", createdAt: "2026-01-01T00:00:00Z", quantity: 1 },
      { batchId: "w", expiryDate: "2027-01-01", createdAt: "2026-01-01T00:00:00Z", quantity: 1 },
    ]).map((b) => b.batchId);
    expect(order).toEqual(["w", "y", "z", "late", "n"]);
  });

  it("with the same expiry the older receipt goes first, whatever the ids; a filled order stops", () => {
    const same = () => [
      { batchId: "a", expiryDate: "2027-01-01", createdAt: "2026-06-02T00:00:00Z", quantity: 5 },
      { batchId: "z", expiryDate: "2027-01-01", createdAt: "2026-06-01T00:00:00Z", quantity: 5 },
      { batchId: "m", expiryDate: "2027-01-01", createdAt: "2026-06-03T00:00:00Z", quantity: 5 },
    ];
    expect(fefoOrder(same()).map((b) => b.batchId)).toEqual(["z", "a", "m"]);
    // Exactly one batch: nothing of the others, not even an empty allocation.
    expect(allocateFefo(same(), 5, TODAY)).toEqual([{ batchId: "z", quantity: 5 }]);
    expect(allocateFefo(same(), 6, TODAY)).toEqual([
      { batchId: "z", quantity: 5 },
      { batchId: "a", quantity: 1 },
    ]);
  });

  it("skips empty batches and the batch that expires today", () => {
    expect(
      allocateFefo(
        [
          { batchId: "today", expiryDate: TODAY, createdAt: "2026-01-01T00:00:00Z", quantity: 5 },
          {
            batchId: "empty",
            expiryDate: "2026-12-20",
            createdAt: "2026-01-01T00:00:00Z",
            quantity: 0,
          },
          {
            batchId: "ok",
            expiryDate: "2026-12-15",
            createdAt: "2026-01-01T00:00:00Z",
            quantity: 5,
          },
        ],
        5,
        TODAY,
      ),
    ).toEqual([{ batchId: "ok", quantity: 5 }]);
  });
});

describe("payments, change and due (D63)", () => {
  it("fixture 1: ৳300 cash for ৳225 keeps ৳225 and gives ৳75 change", () => {
    expect(settle(22500, [{ method: "cash", amount: 30000 }])).toEqual({
      payments: [{ method: "cash", amount: 22500, index: 0 }],
      paid: 22500,
      due: 0,
      cashTendered: 30000,
      change: 7500,
    });
  });

  it("other methods are taken first; cash covers the rest and only cash gives change", () => {
    const s = settle(22500, [
      { method: "cash", amount: 10000 },
      { method: "card", amount: 10000 },
      { method: "bkash", amount: 5000 },
    ]);
    expect(s.payments).toEqual([
      { method: "cash", amount: 7500, index: 0 },
      { method: "card", amount: 10000, index: 1 },
      { method: "bkash", amount: 5000, index: 2 },
    ]);
    expect(s).toMatchObject({ paid: 22500, due: 0, cashTendered: 10000, change: 2500 });
    expect(() => settle(22500, [{ method: "card", amount: 22501 }])).toThrow(/more than the total/);
    expect(() =>
      settle(22500, [
        { method: "card", amount: 22500 },
        { method: "cash", amount: 100 },
      ]),
    ).toThrow(/more than the total/);
  });

  it("a card may pay exactly what is open, alone or after another method", () => {
    expect(settle(22500, [{ method: "card", amount: 22500 }])).toMatchObject({
      paid: 22500,
      due: 0,
      change: 0,
      cashTendered: null,
    });
    expect(
      settle(22500, [
        { method: "bkash", amount: 10000 },
        { method: "card", amount: 12500 },
      ]),
    ).toMatchObject({ paid: 22500, due: 0 });
    expect(() =>
      settle(22500, [
        { method: "bkash", amount: 10000 },
        { method: "card", amount: 12501 },
      ]),
    ).toThrow(/more than the total/);
  });

  it("what is not paid is due", () => {
    expect(settle(22500, [])).toEqual({
      payments: [],
      paid: 0,
      due: 22500,
      cashTendered: null,
      change: 0,
    });
    expect(settle(22500, [{ method: "cash", amount: 10000 }])).toMatchObject({
      paid: 10000,
      due: 12500,
      cashTendered: 10000,
      change: 0,
    });
    expect(settle(0, [])).toMatchObject({ paid: 0, due: 0 });
  });

  it("refuses amounts that are not above zero, cash twice and too many payments", () => {
    expect(() => settle(100, [{ method: "card", amount: 0 }])).toThrow(/Amount/);
    expect(() => settle(100, [{ method: "cash", amount: 0 }])).toThrow(/Amount/);
    expect(() => settle(100, [{ method: "cash", amount: 1.5 }])).toThrow(/Amount/);
    expect(() =>
      settle(100, [
        { method: "cash", amount: 50 },
        { method: "cash", amount: 50 },
      ]),
    ).toThrow(/cash once/);
    expect(() =>
      settle(
        700,
        Array.from({ length: 7 }, () => ({ method: "card" as const, amount: 100 })),
      ),
    ).toThrow(/Too many/);
    expect(() => settle(0, [{ method: "cash", amount: 100 }])).toThrow(/more than the total/);
  });
});

describe("sale input", () => {
  const P = "0198f0c2-7b1e-7c3a-9d5e-1f2a3b4c5d6e";
  const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.success ? [] : r.error!.issues.map((i) => i.message);

  it("reads quantities, prices, discounts and payments as typed", () => {
    const v = SaleInput.parse({
      lines: [
        { productId: P, quantity: " 25 ", discount: { type: "percent", value: "10" } },
        { productId: P, unitId: P, quantity: "2", unitPrice: "12.50" },
      ],
      discount: { type: "fixed", value: "5" },
      payments: [{ method: "cash", amount: "300", reference: " " }],
      note: " ",
    });
    expect(v).toEqual({
      shippingAmount: 0,
      shippingNote: null,
      customerId: null,
      agentId: null,
      expectedTotal: null,
      lines: [
        {
          productId: P,
          unitId: null,
          quantity: 25,
          unitPrice: null,
          discount: { type: "percent", value: 1000 },
          batchId: null,
          lotReason: null,
        },
        {
          productId: P,
          unitId: P,
          quantity: 2,
          unitPrice: 1250,
          discount: { type: "none", value: 0 },
          batchId: null,
          lotReason: null,
        },
      ],
      discount: { type: "fixed", value: 500 },
      payments: [{ method: "cash", amount: 30000, reference: null, note: null }],
      note: null,
      staffNote: null,
      draftId: null,
    });
  });

  it("a discount of zero is no discount; payments may be left out", () => {
    const v = SaleInput.parse({
      lines: [{ productId: P, quantity: "1", discount: { type: "percent", value: "0" } }],
      discount: { type: "fixed", value: "" },
    });
    expect(v.lines[0]!.discount).toEqual({ type: "none", value: 0 });
    expect(v.discount).toEqual({ type: "none", value: 0 });
    expect(v.payments).toEqual([]);
  });

  it("gives one message per wrong field", () => {
    const base = { productId: P, quantity: "1" };
    const bad = (line: object, rest: object = {}) =>
      messages(SaleInput.safeParse({ lines: [{ ...base, ...line }], ...rest }));
    for (const quantity of ["", "0", "1.5", "-1", "abc", "100001", "1e2"]) {
      expect(bad({ quantity }), quantity).toEqual(["Enter a whole number of 1 or more"]);
    }
    expect(bad({ quantity: undefined })).toEqual(["Quantity is required"]);
    expect(bad({ productId: "x" })).toEqual(["Choose a product"]);
    expect(bad({ unitId: "x" })).toEqual(["Choose a unit of this product"]);
    for (const unitPrice of ["-1", "1.234", "abc", "10000000"]) {
      expect(bad({ unitPrice }), unitPrice).toEqual([
        "Enter a price of 0 or more, at most 2 decimals",
      ]);
    }
    expect(bad({ discount: { type: "percent", value: "101" } })).toEqual([
      "Enter a percentage from 0 to 100, at most 2 decimals",
    ]);
    expect(bad({ discount: { type: "fixed", value: "-1" } })).toEqual([
      "Enter an amount of 0 or more, at most 2 decimals",
    ]);
    expect(bad({}, { payments: [{ method: "cash", amount: "0" }] })).toEqual([
      "Enter an amount above 0, at most 2 decimals",
    ]);
    expect(bad({}, { payments: [{ method: "gold", amount: "1" }] })).toEqual([
      "Choose a payment method",
    ]);
    expect(
      bad(
        {},
        {
          payments: [
            { method: "cash", amount: "1" },
            { method: "cash", amount: "1" },
          ],
        },
      ),
    ).toEqual(["Enter the cash once"]);
    expect(bad({}, { customerId: "walk-in" })).toEqual(["Choose a customer"]);
    expect(messages(SaleInput.safeParse({ lines: [] }))).toEqual(["Add at least one product"]);
    expect(messages(SaleInput.safeParse({}))).toEqual(["Add at least one product"]);
    expect(
      messages(SaleInput.safeParse({ lines: Array.from({ length: 101 }, () => base) })),
    ).toEqual(["At most 100 lines on one sale"]);
  });

  it("invoice numbers", () => {
    expect(saleReference(2026, 1)).toBe("INV2026/0001");
    expect(saleReference(2027, 12345)).toBe("INV2027/12345");
  });
});

describe("allocateFromBatch (D91)", () => {
  const today = "2026-12-15";
  const shelf = (): SellableBatch[] => [
    { batchId: "A", expiryDate: "2027-01-14", createdAt: "2026-12-01T00:00:00Z", quantity: 20 },
    { batchId: "B", expiryDate: "2027-03-15", createdAt: "2026-11-01T00:00:00Z", quantity: 30 },
    { batchId: "X", expiryDate: today, createdAt: "2026-10-01T00:00:00Z", quantity: 8 },
    { batchId: "T", expiryDate: "2026-12-16", createdAt: "2026-10-01T00:00:00Z", quantity: 2 },
  ];

  it("takes the whole quantity from that lot and leaves the rest for later lines", () => {
    const s = shelf();
    expect(allocateFromBatch(s, "B", 30, today)).toEqual({
      ok: true,
      allocation: { batchId: "B", quantity: 30 },
    });
    expect(s.find((b) => b.batchId === "B")!.quantity).toBe(0);
    expect(allocateFromBatch(s, "B", 1, today)).toEqual({
      ok: false,
      reason: "missing",
      available: 0,
    });
    expect(allocateFefo(s, 20, today)).toEqual([
      { batchId: "T", quantity: 2 },
      { batchId: "A", quantity: 18 },
    ]);
  });

  it("refuses an expired lot (on its expiry day), a short one and an unknown one", () => {
    expect(allocateFromBatch(shelf(), "X", 1, today)).toEqual({
      ok: false,
      reason: "expired",
      available: 0,
    });
    expect(allocateFromBatch(shelf(), "T", 2, today)).toMatchObject({ ok: true });
    expect(allocateFromBatch(shelf(), "T", 1, "2026-12-16")).toMatchObject({ reason: "expired" });
    expect(allocateFromBatch(shelf(), "A", 21, today)).toEqual({
      ok: false,
      reason: "short",
      available: 20,
    });
    expect(allocateFromBatch(shelf(), "Z", 1, today)).toEqual({
      ok: false,
      reason: "missing",
      available: 0,
    });
    const s = shelf();
    allocateFromBatch(s, "A", 21, today);
    expect(s.find((b) => b.batchId === "A")!.quantity).toBe(20);
    expect(() => allocateFromBatch(shelf(), "A", 0, today)).toThrow(RangeError);
  });
});
