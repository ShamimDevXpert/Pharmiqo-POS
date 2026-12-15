import { describe, expect, it } from "vitest";
import { allocate, formatTaka, parseTaka, percentOf } from "@/lib/money";

describe("parseTaka", () => {
  it.each([
    ["250", 25_000],
    ["250.5", 25_050],
    ["0.01", 1],
    ["1,250.75", 125_075],
    ["৳ 10.00", 1_000],
    ["-45", -4_500],
  ])("%s → %d poisha", (input, expected) => expect(parseTaka(input)).toBe(expected));

  it.each(["", "abc", "1.234", "1.2.3", "10e3", "NaN"])("rejects %j", (input) => {
    expect(() => parseTaka(input)).toThrow(RangeError);
  });
});

describe("formatTaka", () => {
  it.each([
    [0, "৳0.00"],
    [5, "৳0.05"],
    [27_700, "৳277.00"],
    [123_456_789, "৳12,34,567.89"],
    [-4_500, "-৳45.00"],
  ])("%d → %s", (amount, expected) => expect(formatTaka(amount)).toBe(expected));

  it("omits the symbol on request", () =>
    expect(formatTaka(100_000, { symbol: false })).toBe("1,000.00"));
  it("rejects fractional poisha", () => expect(() => formatTaka(1.5)).toThrow(RangeError));
});

describe("percentOf", () => {
  it("fixture 1: 10% of ৳250.00 is ৳25.00", () => expect(percentOf(25_000, 1_000)).toBe(2_500));
  it("rounds half away from zero", () => {
    expect(percentOf(5, 1_000)).toBe(1); // 0.5 → 1
    expect(percentOf(4, 1_000)).toBe(0); // 0.4 → 0
    expect(percentOf(-5, 1_000)).toBe(-1);
  });
  it("accepts 0 and 100%", () => {
    expect(percentOf(999, 0)).toBe(0);
    expect(percentOf(999, 10_000)).toBe(999);
  });
  it.each([-1, 10_001, 12.5])("rejects rate %d", (bp) =>
    expect(() => percentOf(100, bp)).toThrow(),
  );
});

describe("allocate", () => {
  it("sums exactly to the total", () => {
    const parts = allocate(10_000, [1, 1, 1]);
    expect(parts).toEqual([3_334, 3_333, 3_333]);
    expect(parts.reduce((a, b) => a + b)).toBe(10_000);
  });
  it("splits a discount by line value", () =>
    expect(allocate(2_500, [20_000, 5_000])).toEqual([2_000, 500]));
  it("handles negative totals", () => expect(allocate(-100, [1, 2])).toEqual([-33, -67]));
  it("rejects all-zero weights", () => expect(() => allocate(100, [0, 0])).toThrow());
});
