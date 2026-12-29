import { describe, expect, it } from "vitest";
import { allocate } from "@/lib/money";
import {
  MAX_PURCHASE_SUBTOTAL,
  MAX_PURCHASE_UNIT_COST,
  purchaseReference,
  purchaseTotals,
} from "@/lib/purchases";

const none = { type: "none", value: 0 } as const;

describe("purchaseTotals", () => {
  it("multiplies quantity by cost and converts packs to stock units", () => {
    const t = purchaseTotals(
      [
        { enteredQuantity: 10, packQuantity: 1, unitCost: 80 },
        { enteredQuantity: 3, packQuantity: 10, unitCost: 1250 },
      ],
      none,
    );
    expect(t.subtotal).toBe(800 + 3750);
    expect(t.discountAmount).toBe(0);
    expect(t.total).toBe(4550);
    expect(t.lines).toEqual([
      { quantity: 10, lineTotal: 800, discountShare: 0, goodsNet: 800, stockUnitCost: 80 },
      { quantity: 30, lineTotal: 3750, discountShare: 0, goodsNet: 3750, stockUnitCost: 125 },
    ]);
  });

  it("rounds the cost of one stock unit half up", () => {
    // ৳10.00 for a pack of 3 = 333.33… poisha; ৳10.01 / 2 = 500.5 → 501; ৳0.01 / 2 = 0.5 → 1.
    const cost = (unitCost: number, packQuantity: number) =>
      purchaseTotals([{ enteredQuantity: 1, packQuantity, unitCost }], none).lines[0]!
        .stockUnitCost;
    expect(cost(1000, 3)).toBe(333);
    expect(cost(2000, 3)).toBe(667);
    expect(cost(1001, 2)).toBe(501);
    expect(cost(1, 2)).toBe(1);
    expect(cost(1, 3)).toBe(0);
  });

  it("takes a fixed discount off the total and spreads it over the lines exactly", () => {
    const t = purchaseTotals(
      [
        { enteredQuantity: 1, packQuantity: 1, unitCost: 1000 },
        { enteredQuantity: 1, packQuantity: 1, unitCost: 1000 },
        { enteredQuantity: 1, packQuantity: 1, unitCost: 1000 },
      ],
      { type: "fixed", value: 100 },
    );
    expect(t.discountAmount).toBe(100);
    expect(t.total).toBe(2900);
    // 33.33… each: the odd poisha goes to the first line.
    expect(t.lines.map((l) => l.discountShare)).toEqual([34, 33, 33]);
    expect(t.lines.map((l) => l.stockUnitCost)).toEqual([966, 967, 967]);
    expect(t.lines.reduce((n, l) => n + l.discountShare, 0)).toBe(t.discountAmount);
  });

  it("rounds a percentage discount half up to the poisha", () => {
    const one = (unitCost: number, bp: number) =>
      purchaseTotals([{ enteredQuantity: 1, packQuantity: 1, unitCost }], {
        type: "percent",
        value: bp,
      });
    expect(one(999, 500).discountAmount).toBe(50); // 49.95
    expect(one(990, 500).discountAmount).toBe(50); // 49.5
    expect(one(989, 500).discountAmount).toBe(49); // 49.45
    expect(one(999, 10000)).toMatchObject({ discountAmount: 999, total: 0 });
    expect(one(999, 10000).lines[0]!.stockUnitCost).toBe(0);
    expect(one(999, 0)).toMatchObject({ discountAmount: 0, total: 999 });
  });

  it("gives free goods no share of the discount and a cost of zero", () => {
    const t = purchaseTotals(
      [
        { enteredQuantity: 10, packQuantity: 1, unitCost: 500 },
        { enteredQuantity: 2, packQuantity: 1, unitCost: 0 },
      ],
      { type: "percent", value: 1000 },
    );
    expect(t.lines[1]).toEqual({
      quantity: 2,
      lineTotal: 0,
      discountShare: 0,
      goodsNet: 0,
      stockUnitCost: 0,
    });
    expect(t.lines[0]).toEqual({
      quantity: 10,
      lineTotal: 5000,
      discountShare: 500,
      goodsNet: 4500,
      stockUnitCost: 450,
    });
  });

  it("accepts a purchase of free goods only, without a discount", () => {
    const lines = [{ enteredQuantity: 5, packQuantity: 1, unitCost: 0 }];
    expect(purchaseTotals(lines, none).total).toBe(0);
    expect(purchaseTotals(lines, { type: "percent", value: 1000 }).discountAmount).toBe(0);
    expect(() => purchaseTotals(lines, { type: "fixed", value: 1 })).toThrow(
      /more than the subtotal/,
    );
  });

  it("refuses a fixed discount above the subtotal, and allows one equal to it", () => {
    const lines = [{ enteredQuantity: 2, packQuantity: 1, unitCost: 500 }];
    expect(() => purchaseTotals(lines, { type: "fixed", value: 1001 })).toThrow(
      /more than the subtotal/,
    );
    expect(purchaseTotals(lines, { type: "fixed", value: 1000 }).total).toBe(0);
  });

  it("stays exact on the largest purchase allowed", () => {
    // 100 units at the highest cost: ৳99,99,99,999.00, just under the cap.
    expect(100 * MAX_PURCHASE_UNIT_COST).toBeLessThanOrEqual(MAX_PURCHASE_SUBTOTAL);
    const t = purchaseTotals(
      [
        { enteredQuantity: 1, packQuantity: 7, unitCost: MAX_PURCHASE_UNIT_COST },
        { enteredQuantity: 49, packQuantity: 1, unitCost: MAX_PURCHASE_UNIT_COST },
        { enteredQuantity: 50, packQuantity: 1, unitCost: MAX_PURCHASE_UNIT_COST },
      ],
      { type: "percent", value: 3333 },
    );
    expect(t.lines.reduce((n, l) => n + l.lineTotal, 0)).toBe(t.subtotal);
    expect(t.lines.reduce((n, l) => n + l.discountShare, 0)).toBe(t.discountAmount);
    expect(t.total).toBe(t.subtotal - t.discountAmount);
    // Checked against BigInt arithmetic.
    const exact = (BigInt(t.subtotal) * 3333n + 5000n) / 10000n;
    expect(BigInt(t.discountAmount)).toBe(exact);
    const share0 = (exact * BigInt(t.lines[0]!.lineTotal)) / BigInt(t.subtotal);
    expect(BigInt(t.lines[0]!.discountShare) - share0).toBeLessThanOrEqual(1n);
  });

  it("refuses sizes outside the limits and anything that is not a whole number", () => {
    const l = { enteredQuantity: 1, packQuantity: 1, unitCost: 100 };
    expect(() => purchaseTotals([], none)).toThrow(/at least one line/);
    expect(() => purchaseTotals([{ ...l, enteredQuantity: 0 }], none)).toThrow(RangeError);
    expect(() => purchaseTotals([{ ...l, enteredQuantity: 1.5 }], none)).toThrow(RangeError);
    expect(() => purchaseTotals([{ ...l, packQuantity: 0 }], none)).toThrow(RangeError);
    expect(() => purchaseTotals([{ ...l, unitCost: -1 }], none)).toThrow(RangeError);
    expect(() => purchaseTotals([{ ...l, unitCost: 0.5 }], none)).toThrow(RangeError);
    expect(() => purchaseTotals([{ ...l, unitCost: MAX_PURCHASE_UNIT_COST + 1 }], none)).toThrow(
      /too large/,
    );
    expect(() =>
      purchaseTotals([{ ...l, enteredQuantity: 1000, unitCost: MAX_PURCHASE_UNIT_COST }], none),
    ).toThrow(/too large/);
    const big = { enteredQuantity: 60, packQuantity: 1, unitCost: MAX_PURCHASE_UNIT_COST };
    expect(() => purchaseTotals([big, big], none)).toThrow(/too large/);
    expect(() => purchaseTotals([l], { type: "fixed", value: -1 })).toThrow(RangeError);
    expect(() => purchaseTotals([l], { type: "percent", value: 10001 })).toThrow(RangeError);
  });
});

describe("allocate on large amounts", () => {
  it("is exact when total × weight is beyond 2^53", () => {
    const total = 33_333_333_333;
    const weights = [70_000_000_001, 20_000_000_000, 9_999_999_998];
    const parts = allocate(total, weights);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
    parts.forEach((p, i) => {
      const floor = (BigInt(total) * BigInt(weights[i]!)) / sum;
      expect([floor, floor + 1n]).toContain(BigInt(p));
    });
  });
});

describe("purchaseReference", () => {
  it("pads to four digits and grows beyond", () => {
    expect(purchaseReference(2026, 1)).toBe("PO2026/0001");
    expect(purchaseReference(2026, 94)).toBe("PO2026/0094");
    expect(purchaseReference(2027, 12345)).toBe("PO2027/12345");
  });
});
