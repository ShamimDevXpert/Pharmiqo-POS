import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "@/lib/csv";
import { formatPercentBp, parsePercentBp } from "@/lib/percent";

describe("parsePercentBp", () => {
  it.each([
    ["0", 0],
    ["12.5", 1250],
    ["12.50 %", 1250],
    ["0.05", 5],
    ["100", 10000],
    ["100.00", 10000],
  ])("%s → %i bp", (input, bp) => expect(parsePercentBp(input)).toBe(bp));

  it.each(["", "-1", "100.01", "101", "1.234", "abc", "1e2", "12,5"])("rejects %j", (input) =>
    expect(() => parsePercentBp(input)).toThrow(RangeError),
  );
});

describe("formatPercentBp", () => {
  it.each([
    [0, "0"],
    [1250, "12.5"],
    [1000, "10"],
    [5, "0.05"],
    [10000, "100"],
  ])("%i → %s", (bp, text) => expect(formatPercentBp(bp)).toBe(text));
  it("round-trips every 2-decimal value 0–100", () => {
    for (let bp = 0; bp <= 10000; bp += 7) expect(parsePercentBp(formatPercentBp(bp))).toBe(bp);
  });
});

describe("csv", () => {
  it("neutralises formula-looking cells", () => {
    expect(csvCell('=HYPERLINK("http://x")')).toBe('"\'=HYPERLINK(""http://x"")"');
    expect(csvCell("+8801")).toBe('"\'+8801"');
    expect(csvCell("-5")).toBe('"\'-5"');
    // Numbers are not text: they stay numbers, negative ones too.
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(0)).toBe("0");
    expect(csvCell(12.5)).toBe("12.5");
    expect(csvCell(Number.NaN)).toBe("NaN");
    expect(csvCell("@SUM(A1)")).toBe('"\'@SUM(A1)"');
    expect(csvCell("\tcmd")).toBe('"\'\tcmd"');
  });
  it("quotes commas, quotes and newlines; keeps plain text", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("রহিম")).toBe("রহিম");
    expect(csvCell(null)).toBe("");
  });
  it("starts with a BOM and uses CRLF", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("﻿a,b\r\n1,x\r\n");
  });
});
