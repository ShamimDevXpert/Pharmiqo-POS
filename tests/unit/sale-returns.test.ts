import { describe, expect, it } from "vitest";
import { lineNets, saleReturnReference, saleReturnValue, settleReturn } from "@/lib/sale-returns";
import { SaleReturnInput } from "@/lib/validation/sales";

const LINE = "0b7f6c8e-4d2a-4f4e-9a51-1c2d3e4f5a6b";
const LOT_A = "1c8f6c8e-4d2a-4f4e-9a51-1c2d3e4f5a6b";
const LOT_B = "2d9f6c8e-4d2a-4f4e-9a51-1c2d3e4f5a6b";

describe("saleReturnReference (D94)", () => {
  it("pads to four digits and grows past them", () => {
    expect(saleReturnReference(2026, 7)).toBe("SR2026/0007");
    expect(saleReturnReference(2027, 12345)).toBe("SR2027/12345");
  });
});

describe("lineNets (D95)", () => {
  it("keeps line totals when there is no invoice discount", () => {
    expect(lineNets([22500, 1000], 0)).toEqual([22500, 1000]);
    expect(lineNets([0, 0], 500)).toEqual([0, 0]);
  });

  it("shares the invoice discount by line total and adds up exactly", () => {
    const nets = lineNets([10000, 20000, 3333], 1000);
    expect(nets.reduce((a, b) => a + b, 0)).toBe(33333 - 1000);
    expect(nets).toEqual([10000 - 300, 20000 - 600, 3333 - 100]);
    // Odd shares: largest remainder, never a poisha lost.
    const odd = lineNets([1, 1, 1], 2);
    expect(odd.reduce((a, b) => a + b, 0)).toBe(1);
    expect(odd.every((n) => n >= 0)).toBe(true);
  });
});

describe("saleReturnValue (D95, fixture 2)", () => {
  it("values five of 25 tablets sold for ৳225 at ৳45", () => {
    expect(saleReturnValue(22500, 25, 0, 5)).toBe(4500);
  });

  it("adds up to the line net over partial returns", () => {
    const steps = [1, 1, 1];
    let back = 0;
    let sum = 0;
    for (const s of steps) {
      sum += saleReturnValue(10000, 3, back, s);
      back += s;
    }
    expect(sum).toBe(10000);
    expect(saleReturnValue(22500, 25, 5, 20)).toBe(18000);
  });
});

describe("settleReturn (D96)", () => {
  it("pays all back when the sale owes nothing", () => {
    expect(settleReturn(4500, 0)).toEqual({ credit: 0, refund: 4500 });
    expect(settleReturn(4500, -100)).toEqual({ credit: 0, refund: 4500 });
  });

  it("first lowers the due, then pays back the rest", () => {
    expect(settleReturn(5000, 4000)).toEqual({ credit: 4000, refund: 1000 });
    expect(settleReturn(3000, 4000)).toEqual({ credit: 3000, refund: 0 });
  });

  it("refuses a return of nothing", () => {
    expect(() => settleReturn(0, 0)).toThrow(RangeError);
    expect(() => settleReturn(-1, 0)).toThrow(RangeError);
    expect(() => settleReturn(1.5, 0)).toThrow(RangeError);
  });
});

describe("SaleReturnInput", () => {
  it("reads quantities as whole numbers and defaults to cash", () => {
    const v = SaleReturnInput.parse({
      lines: [{ saleLineId: LINE, batchId: LOT_A, quantity: " 5 " }],
    });
    expect(v.lines[0]!.quantity).toBe(5);
    expect(v.refundMethod).toBe("cash");
    expect(v.note).toBeNull();
  });

  it("refuses an empty return, zero, fractions and advance as refund method", () => {
    expect(SaleReturnInput.safeParse({ lines: [] }).success).toBe(false);
    for (const quantity of ["0", "1.5", "-1", "x", "1234567"]) {
      expect(
        SaleReturnInput.safeParse({ lines: [{ saleLineId: LINE, batchId: LOT_A, quantity }] })
          .success,
      ).toBe(false);
    }
    expect(
      SaleReturnInput.safeParse({
        lines: [{ saleLineId: LINE, batchId: LOT_A, quantity: "1" }],
        refundMethod: "advance",
      }).success,
    ).toBe(false);
  });

  it("refuses the same lot twice but takes two lots of one line", () => {
    const twice = SaleReturnInput.safeParse({
      lines: [
        { saleLineId: LINE, batchId: LOT_A, quantity: "1" },
        { saleLineId: LINE, batchId: LOT_A, quantity: "2" },
      ],
    });
    expect(twice.success).toBe(false);
    expect(twice.error?.issues[0]?.path).toEqual(["lines", 1, "batchId"]);
    expect(
      SaleReturnInput.safeParse({
        lines: [
          { saleLineId: LINE, batchId: LOT_A, quantity: "1" },
          { saleLineId: LINE, batchId: LOT_B, quantity: "2" },
        ],
      }).success,
    ).toBe(true);
  });
});
