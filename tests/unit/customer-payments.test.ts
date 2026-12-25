import { describe, expect, it } from "vitest";
import { allocateOldestFirst } from "@/lib/customer-payments";

describe("spreading a payment oldest first (D86, D87)", () => {
  const due = [
    { id: "a", open: 10000 },
    { id: "b", open: 5000 },
  ];
  it("pays the oldest in full before the next; the rest is left over", () => {
    expect(allocateOldestFirst(due, 12000)).toEqual({
      parts: [
        { id: "a", amount: 10000 },
        { id: "b", amount: 2000 },
      ],
      rest: 0,
    });
    expect(allocateOldestFirst(due, 22000)).toEqual({
      parts: [
        { id: "a", amount: 10000 },
        { id: "b", amount: 5000 },
      ],
      rest: 7000,
    });
    expect(allocateOldestFirst(due, 10000).parts).toEqual([{ id: "a", amount: 10000 }]);
  });

  it("nothing open: all is left over; nothing paid: no parts", () => {
    expect(allocateOldestFirst([], 500)).toEqual({ parts: [], rest: 500 });
    expect(allocateOldestFirst([{ id: "z", open: 0 }, ...due], 1)).toEqual({
      parts: [{ id: "a", amount: 1 }],
      rest: 0,
    });
    expect(allocateOldestFirst(due, 0)).toEqual({ parts: [], rest: 0 });
  });

  it("refuses an amount that is not whole poisha", () => {
    for (const bad of [-1, 1.5, Number.NaN]) {
      expect(() => allocateOldestFirst(due, bad)).toThrow(RangeError);
    }
  });
});
