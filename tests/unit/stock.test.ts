import { describe, expect, it } from "vitest";
import { expiryState, parseExpiryInput } from "@/lib/stock";
import { IdempotencyKey, OpeningStockInput } from "@/lib/validation/stock";

describe("expiry as typed", () => {
  it("reads DD-MM-YYYY with common separators", () => {
    expect(parseExpiryInput("05-03-2027")).toBe("2027-03-05");
    expect(parseExpiryInput(" 5/3/2027 ")).toBe("2027-03-05");
    expect(parseExpiryInput("31.12.2028")).toBe("2028-12-31");
    expect(parseExpiryInput("29-02-2028")).toBe("2028-02-29");
  });

  it("reads MM-YYYY as the last day of that month", () => {
    expect(parseExpiryInput("02-2027")).toBe("2027-02-28");
    expect(parseExpiryInput("2/2028")).toBe("2028-02-29");
    expect(parseExpiryInput("12 2026")).toBe("2026-12-31");
    expect(parseExpiryInput("04-2027")).toBe("2027-04-30");
  });

  it("refuses what is not a date", () => {
    for (const bad of [
      "",
      "2027",
      "31-02-2027",
      "29-02-2027",
      "13-2027",
      "00-2027",
      "05-03-27",
      "2027-03-05",
      "5-3-1999",
      "ab-cd-2027",
      "1-1-1-2027",
    ]) {
      expect(() => parseExpiryInput(bad), bad).toThrow(RangeError);
    }
  });

  it("classifies an expiry date against the business day", () => {
    const today = "2026-12-14";
    expect(expiryState(null, today)).toBe("none");
    expect(expiryState("2026-12-13", today)).toBe("expired");
    expect(expiryState("2026-12-14", today)).toBe("expired"); // Q4 / D62: expired from the morning of the date
    expect(expiryState("2026-12-15", today)).toBe("soon");
    expect(expiryState("2027-03-14", today)).toBe("soon"); // day 90
    expect(expiryState("2027-03-15", today)).toBe("ok"); // day 91
  });
});

describe("opening stock request", () => {
  const branchId = "00000000-0000-4000-8000-000000000001";
  const line = (over: Record<string, unknown> = {}) => ({
    quantity: "10",
    unitCost: "1.25",
    lotNumber: " L1 ",
    expiryDate: "2027-06-30",
    ...over,
  });
  const issues = (lines: unknown[], branch: unknown = branchId) => {
    const r = OpeningStockInput.safeParse({ branchId: branch, lines });
    return r.success ? [] : r.error.issues.map((i) => i.path.join(".")).sort();
  };

  it("normalises a valid request", () => {
    expect(
      OpeningStockInput.parse({
        branchId,
        lines: [line(), line({ lotNumber: "", expiryDate: null, unitCost: "0" })],
      }),
    ).toEqual({
      branchId,
      lines: [
        { quantity: 10, unitCost: 125, lotNumber: "L1", expiryDate: "2027-06-30" },
        { quantity: 10, unitCost: 0, lotNumber: null, expiryDate: null },
      ],
    });
  });

  it("names every bad field", () => {
    expect(issues([line({ quantity: "0" })])).toEqual(["lines.0.quantity"]);
    expect(issues([line({ quantity: "1.5" })])).toEqual(["lines.0.quantity"]);
    expect(issues([line({ quantity: "1000001" })])).toEqual(["lines.0.quantity"]);
    expect(issues([line({ quantity: "1000000" })])).toEqual([]);
    expect(issues([line({ unitCost: "-1" })])).toEqual(["lines.0.unitCost"]);
    expect(issues([line({ unitCost: "1.234" })])).toEqual(["lines.0.unitCost"]);
    expect(issues([line({ unitCost: "1000000" })])).toEqual(["lines.0.unitCost"]);
    expect(issues([line({ unitCost: "" })])).toEqual(["lines.0.unitCost"]);
    expect(issues([line({ lotNumber: "x".repeat(41) })])).toEqual(["lines.0.lotNumber"]);
    // Expiry must be given or explicitly absent.
    expect(issues([line({ expiryDate: undefined })])).toEqual(["lines.0.expiryDate"]);
    expect(issues([line({ expiryDate: "" })])).toEqual(["lines.0.expiryDate"]);
    expect(issues([line({ expiryDate: "30-06-2027" })])).toEqual(["lines.0.expiryDate"]);
    expect(issues([line({ expiryDate: "2027-02-30" })])).toEqual(["lines.0.expiryDate"]);
    expect(issues([line({ expiryDate: "1999-01-01" })])).toEqual(["lines.0.expiryDate"]);
    expect(issues([line(), line({ quantity: "x", unitCost: "y", expiryDate: "z" })])).toEqual([
      "lines.1.expiryDate",
      "lines.1.quantity",
      "lines.1.unitCost",
    ]);
    expect(issues([])).toEqual(["lines"]);
    expect(issues(Array.from({ length: 21 }, () => line()))).toEqual(["lines"]);
    expect(issues([line()], "nope")).toEqual(["branchId"]);
  });

  it("checks the idempotency key", () => {
    expect(IdempotencyKey.safeParse("a".repeat(16)).success).toBe(true);
    expect(IdempotencyKey.safeParse("a".repeat(15)).success).toBe(false);
    expect(IdempotencyKey.safeParse("a".repeat(65)).success).toBe(false);
    expect(IdempotencyKey.safeParse("has space 1234567").success).toBe(false);
    expect(IdempotencyKey.safeParse(undefined).success).toBe(false);
  });
});
