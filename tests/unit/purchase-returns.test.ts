import { describe, expect, it } from "vitest";
import { purchaseReturnReference, returnAmount, returnPaymentStatus } from "@/lib/purchase-returns";

describe("returnAmount (D48)", () => {
  it("gives back exactly the net cost when the whole line is returned at once", () => {
    expect(returnAmount(10000, 3, 0, 3)).toBe(10000);
    expect(returnAmount(0, 5, 0, 5)).toBe(0);
    expect(returnAmount(1, 1_000_000, 0, 1_000_000)).toBe(1);
  });

  it("adds up to the net cost over any sequence of partial returns", () => {
    // ৳100.00 over 3 units: 33.33, 33.34, 33.33 (each step rounds the running total half up).
    expect(returnAmount(10000, 3, 0, 1)).toBe(3333);
    expect(returnAmount(10000, 3, 1, 1)).toBe(3334);
    expect(returnAmount(10000, 3, 2, 1)).toBe(3333);
    for (const [net, quantity, steps] of [
      [10000, 3, [1, 1, 1]],
      [9999, 7, [2, 4, 1]],
      [1, 3, [1, 1, 1]],
      [48600, 60, [7, 13, 40]],
      [99_999_999_999, 1_000_000, [1, 333_333, 666_666]],
    ] as const) {
      let returned = 0;
      let sum = 0;
      for (const n of steps) {
        const amount = returnAmount(net, quantity, returned, n);
        expect(amount).toBeGreaterThanOrEqual(0);
        sum += amount;
        returned += n;
      }
      expect(sum, `${net} over ${quantity}`).toBe(net);
    }
  });

  it("does not depend on how the returns are split", () => {
    const together = returnAmount(9999, 7, 0, 5);
    const apart = returnAmount(9999, 7, 0, 2) + returnAmount(9999, 7, 2, 3);
    expect(apart).toBe(together);
    // 9999 × 5 / 7 = 7142.14…
    expect(together).toBe(7142);
  });

  it("stays exact beyond 2^53", () => {
    // 99,999,999,999 × 999,999 is about 1e17; the remaining unit is worth the rest.
    const most = returnAmount(99_999_999_999, 1_000_000, 0, 999_999);
    expect(most).toBe(99_999_899_999);
    expect(most + returnAmount(99_999_999_999, 1_000_000, 999_999, 1)).toBe(99_999_999_999);
  });

  it("refuses more than was received, zero, fractions and negatives", () => {
    expect(() => returnAmount(100, 3, 2, 2)).toThrow(RangeError);
    expect(() => returnAmount(100, 3, 0, 0)).toThrow(RangeError);
    expect(() => returnAmount(100, 3, 0, 1.5)).toThrow(RangeError);
    expect(() => returnAmount(-1, 3, 0, 1)).toThrow(RangeError);
    expect(() => returnAmount(100, 0, 0, 1)).toThrow(RangeError);
    expect(() => returnAmount(100, 3, -1, 1)).toThrow(RangeError);
  });
});

describe("returnPaymentStatus", () => {
  it("is due, partial or paid", () => {
    expect(returnPaymentStatus(100, 0)).toBe("due");
    expect(returnPaymentStatus(100, 1)).toBe("partial");
    expect(returnPaymentStatus(100, 99)).toBe("partial");
    expect(returnPaymentStatus(100, 100)).toBe("paid");
    // Free goods sent back: nothing is owed.
    expect(returnPaymentStatus(0, 0)).toBe("paid");
  });
});

describe("purchaseReturnReference", () => {
  it("formats PR<year>/<4 digits> and grows", () => {
    expect(purchaseReturnReference(2026, 7)).toBe("PR2026/0007");
    expect(purchaseReturnReference(2026, 12345)).toBe("PR2026/12345");
  });
});
