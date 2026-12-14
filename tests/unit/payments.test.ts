import { describe, expect, it } from "vitest";
import { dueDate, paymentStatus } from "@/lib/payments";

describe("dueDate", () => {
  it("adds days across months and years", () => {
    expect(dueDate("2026-12-14", 30, "days")).toBe("2027-01-13");
    expect(dueDate("2026-12-31", 1, "days")).toBe("2027-01-01");
    expect(dueDate("2028-02-28", 1, "days")).toBe("2028-02-29");
    expect(dueDate("2026-01-01", 3650, "days")).toBe("2035-12-30");
  });
  it("adds months and stops at the end of a shorter month", () => {
    expect(dueDate("2026-01-15", 1, "months")).toBe("2026-02-15");
    expect(dueDate("2026-01-31", 1, "months")).toBe("2026-02-28");
    expect(dueDate("2028-01-31", 1, "months")).toBe("2028-02-29");
    expect(dueDate("2026-08-31", 1, "months")).toBe("2026-09-30");
    expect(dueDate("2026-11-30", 3, "months")).toBe("2027-02-28");
    expect(dueDate("2026-12-14", 12, "months")).toBe("2027-12-14");
    expect(dueDate("2026-03-31", 25, "months")).toBe("2028-04-30");
  });
  it("is null without a pay term and refuses bad input", () => {
    expect(dueDate("2026-12-14", null, null)).toBeNull();
    expect(dueDate("2026-12-14", 30, null)).toBeNull();
    expect(() => dueDate("2026-02-30", 1, "days")).toThrow(RangeError);
    expect(() => dueDate("2026-02-01", 0, "days")).toThrow(RangeError);
    expect(() => dueDate("2026-02-01", 1.5, "months")).toThrow(RangeError);
  });
});

describe("paymentStatus", () => {
  const base = { status: "received", total: 1000, dueDate: "2026-12-14" } as const;
  it("follows D01 §5.2", () => {
    expect(paymentStatus({ ...base, paid: 1000, today: "2027-01-01" })).toBe("paid");
    expect(paymentStatus({ ...base, paid: 0, today: "2026-12-13" })).toBe("due");
    expect(paymentStatus({ ...base, paid: 1, today: "2026-12-13" })).toBe("partial");
    expect(paymentStatus({ ...base, paid: 999, today: "2026-12-15" })).toBe("partial_overdue");
    expect(paymentStatus({ ...base, paid: 0, today: "2026-12-15" })).toBe("overdue");
  });
  it("is not overdue on the due date itself, and never without a pay term", () => {
    expect(paymentStatus({ ...base, paid: 0, today: "2026-12-14" })).toBe("due");
    expect(paymentStatus({ ...base, dueDate: null, paid: 0, today: "2099-01-01" })).toBe("due");
    expect(paymentStatus({ ...base, dueDate: null, paid: 5, today: "2099-01-01" })).toBe("partial");
  });
  it("owes nothing for free goods or before the goods are received", () => {
    expect(paymentStatus({ ...base, total: 0, paid: 0, today: "2027-01-01" })).toBe("paid");
    expect(paymentStatus({ ...base, status: "ordered", paid: 0, today: "2027-01-01" })).toBe(
      "none",
    );
  });
});
