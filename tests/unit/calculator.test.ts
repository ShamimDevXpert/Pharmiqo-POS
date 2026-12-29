import { describe, expect, it } from "vitest";
import { calculate } from "@/lib/calculator";

describe("calculate", () => {
  it.each([
    ["2+3×4", 14],
    ["(2+3)*4", 20],
    ["0.1+0.2", 0.3],
    ["10 − 4 − 3", 3],
    ["100÷8÷2", 6.25],
    ["12,34,567.50 + 0.50", 1234568],
    ["250*10%", 25],
    ["-5+2", -3],
    ["2*-3", -6],
    [".5*4", 2],
    ["0*-1", 0],
  ])("%s = %d", (text, value) => expect(calculate(text)).toBe(value));

  it.each(["", "2+", "5/0", "2..3", "(2+3", "2)", "alert(1)", "2 3 x", "%"])("refuses %j", (text) =>
    expect(calculate(text)).toBeNull(),
  );
});
