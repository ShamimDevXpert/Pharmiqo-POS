import { describe, expect, it } from "vitest";
import {
  businessDate,
  formatDisplayDate,
  formatDisplayDateTime,
  shiftIsoDate,
  isValidIsoDate,
  parseDisplayDate,
} from "@/lib/dates";

describe("businessDate (Asia/Dhaka, UTC+6, no DST)", () => {
  it("is the same day before 18:00 UTC", () => {
    expect(businessDate(new Date("2026-12-14T17:59:59Z"))).toBe("2026-12-14");
  });
  it("rolls to the next day at Dhaka midnight (18:00 UTC)", () => {
    expect(businessDate(new Date("2026-12-14T18:00:00Z"))).toBe("2026-12-15");
  });
  it("handles the year boundary", () => {
    expect(businessDate(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01-01");
  });
});

describe("display dates (DD-MM-YYYY)", () => {
  it("formats", () => expect(formatDisplayDate("2026-12-14")).toBe("14-12-2026"));
  it("parses", () => expect(parseDisplayDate(" 29-02-2028 ")).toBe("2028-02-29"));
  it.each(["31-02-2026", "29-02-2027", "2026-12-14", "1-1-2026", "00-01-2026"])("rejects %s", (v) =>
    expect(() => parseDisplayDate(v)).toThrow(RangeError),
  );
  it("validates ISO dates", () => {
    expect(isValidIsoDate("2026-04-31")).toBe(false);
    expect(isValidIsoDate("2026-04-30")).toBe(true);
  });
  it("formats an instant with 12-hour time", () => {
    expect(formatDisplayDateTime(new Date("2026-12-11T15:06:00Z"))).toBe("11-12-2026 09:06 PM");
  });
});

describe("shiftIsoDate", () => {
  it("moves across month, year and leap-day boundaries", () => {
    expect(shiftIsoDate("2026-12-16", -6)).toBe("2026-12-10");
    expect(shiftIsoDate("2027-01-03", -6)).toBe("2026-12-28");
    expect(shiftIsoDate("2028-03-01", -1)).toBe("2028-02-29");
    expect(shiftIsoDate("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("rejects an impossible date", () => {
    expect(() => shiftIsoDate("2026-02-30", 1)).toThrow(RangeError);
  });
});
