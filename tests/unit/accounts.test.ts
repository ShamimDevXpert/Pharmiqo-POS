import { describe, expect, it } from "vitest";
import { advanceRefundReference, openingBalanceReference, statement } from "@/lib/accounts";

const entries = [
  { date: "2026-12-01", amount: 1_000 },
  { date: "2026-12-05", amount: 500 },
  { date: "2026-12-05", amount: -700 },
  { date: "2026-12-09", amount: -1_200 },
];

describe("statement (D113)", () => {
  it("runs a balance over every entry", () => {
    const s = statement(entries, "", "");
    expect(s.rows.map((r) => r.balance)).toEqual([1_000, 1_500, 800, -400]);
    expect(s).toMatchObject({ broughtForward: 0, added: 1_500, taken: 1_900, closing: -400 });
  });
  it("brings forward what stood before the period and stops at its end", () => {
    const s = statement(entries, "2026-12-05", "2026-12-05");
    expect(s.rows.map((r) => r.balance)).toEqual([1_500, 800]);
    expect(s).toMatchObject({ broughtForward: 1_000, added: 500, taken: 700, closing: 800 });
  });
  it("a period without entries keeps the balance", () => {
    expect(statement(entries, "2026-12-20", "")).toMatchObject({
      broughtForward: -400,
      rows: [],
      closing: -400,
    });
    expect(statement([], "", "")).toMatchObject({ rows: [], closing: 0 });
  });
});

it("numbers openings and advance refunds by year", () => {
  expect(openingBalanceReference(2026, 7)).toBe("OB2026/0007");
  expect(advanceRefundReference(2027, 12_345)).toBe("AR2027/12345");
});
