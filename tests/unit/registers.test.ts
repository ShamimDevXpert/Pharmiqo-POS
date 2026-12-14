import { describe, expect, it } from "vitest";
import { cashDifference, cashState, hoursOpen, LONG_SHIFT_HOURS } from "@/lib/registers";
import { CloseRegisterInput, OpenRegisterInput } from "@/lib/validation/registers";

const BRANCH = "0198f0c2-7b1e-7c3a-9d5e-1f2a3b4c5d6e";

describe("cash register figures", () => {
  it("takes the difference as counted minus expected, in poisha", () => {
    expect(cashDifference(148050, 150050)).toBe(-2000);
    expect(cashDifference(150051, 150050)).toBe(1);
    expect(cashDifference(0, 0)).toBe(0);
  });

  it("names a difference exact, over or short", () => {
    expect(cashState(0)).toBe("exact");
    expect(cashState(1)).toBe("over");
    expect(cashState(-1)).toBe("short");
  });

  it("counts whole hours open and never goes below zero", () => {
    const opened = new Date("2026-12-14T03:00:00Z");
    expect(hoursOpen(opened, new Date("2026-12-14T03:59:59Z"))).toBe(0);
    expect(hoursOpen(opened, new Date("2026-12-14T04:00:00Z"))).toBe(1);
    expect(hoursOpen(opened, new Date("2026-12-15T02:59:59Z"))).toBe(LONG_SHIFT_HOURS - 1);
    expect(hoursOpen(opened, new Date("2026-12-15T03:00:00Z"))).toBe(LONG_SHIFT_HOURS);
    expect(hoursOpen(opened, new Date("2026-12-14T02:00:00Z"))).toBe(0);
  });
});

describe("cash register input", () => {
  const open = (openingCash: unknown, extra: object = {}) =>
    OpenRegisterInput.safeParse({ branchId: BRANCH, openingCash, ...extra });
  const messages = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
    r.success ? [] : r.error!.issues.map((i) => i.message);

  it("reads the opening cash as poisha, zero included", () => {
    expect(open("1500.50").data).toEqual({ branchId: BRANCH, openingCash: 150050, note: null });
    expect(open(" 0 ").data?.openingCash).toBe(0);
    expect(open("99999999.99").data?.openingCash).toBe(9_999_999_999);
    expect(open("10", { note: "  float  " }).data?.note).toBe("float");
  });

  it("gives one message for an empty, negative, too large or over-precise amount", () => {
    expect(messages(open(""))).toEqual(["Enter the cash in the drawer"]);
    expect(messages(open("   "))).toEqual(["Enter the cash in the drawer"]);
    expect(messages(open(undefined))).toEqual(["Enter the cash in the drawer"]);
    const range = ["Enter an amount from 0 to 99,999,999.99, at most 2 decimals"];
    expect(messages(open("-1"))).toEqual(range);
    expect(messages(open("100000000"))).toEqual(range);
    expect(messages(open("1.005"))).toEqual(range);
    expect(messages(open("abc"))).toEqual(range);
  });

  it("needs a business location and limits the note", () => {
    expect(messages(OpenRegisterInput.safeParse({ branchId: "x", openingCash: "1" }))).toEqual([
      "Choose a business location",
    ]);
    expect(messages(open("1", { note: "n".repeat(301) }))).toEqual(["At most 300 characters"]);
    expect(open("1", { note: "n".repeat(300) }).success).toBe(true);
  });

  it("reads the closing count, card slips and cheques", () => {
    expect(
      CloseRegisterInput.parse({ countedCash: "20", cardSlips: "2", cheques: " 0 ", note: "" }),
    ).toEqual({ countedCash: 2000, cardSlips: 2, cheques: 0, note: null });
    expect(
      CloseRegisterInput.parse({ countedCash: "0", cardSlips: "9999", cheques: "1" }).cardSlips,
    ).toBe(9999);
  });

  it("gives one message per wrong closing field", () => {
    const r = CloseRegisterInput.safeParse({ countedCash: "", cardSlips: "", cheques: "1.5" });
    expect(messages(r)).toEqual([
      "Enter the cash you counted",
      "Enter the number of card slips",
      "Enter a whole number from 0 to 9999",
    ]);
    expect(
      messages(
        CloseRegisterInput.safeParse({ countedCash: "1", cardSlips: "10000", cheques: "-1" }),
      ),
    ).toEqual(["Enter a whole number from 0 to 9999", "Enter a whole number from 0 to 9999"]);
  });
});
