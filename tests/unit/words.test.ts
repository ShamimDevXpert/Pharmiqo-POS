import { describe, expect, it } from "vitest";
import { MAX_SALE_TOTAL } from "@/lib/sales";
import { numberInWords, takaInWords } from "@/lib/words";

describe("numbers in words (D74)", () => {
  it.each([
    [0, "Zero"],
    [1, "One"],
    [9, "Nine"],
    [10, "Ten"],
    [11, "Eleven"],
    [19, "Nineteen"],
    [20, "Twenty"],
    [21, "Twenty-One"],
    [45, "Forty-Five"],
    [99, "Ninety-Nine"],
    [100, "One Hundred"],
    [101, "One Hundred One"],
    [110, "One Hundred Ten"],
    [225, "Two Hundred Twenty-Five"],
    [277, "Two Hundred Seventy-Seven"],
    [999, "Nine Hundred Ninety-Nine"],
    [1000, "One Thousand"],
    [1001, "One Thousand One"],
    [1150, "One Thousand One Hundred Fifty"],
    [10_000, "Ten Thousand"],
    [99_999, "Ninety-Nine Thousand Nine Hundred Ninety-Nine"],
    [100_000, "One Lakh"],
    [100_001, "One Lakh One"],
    [250_000, "Two Lakh Fifty Thousand"],
    [1_234_567, "Twelve Lakh Thirty-Four Thousand Five Hundred Sixty-Seven"],
    [9_999_999, "Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine"],
    [10_000_000, "One Crore"],
    [10_000_100, "One Crore One Hundred"],
    [123_456_789, "Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine"],
    [1_000_000_000, "One Hundred Crore"],
    [12_345_000_000, "One Thousand Two Hundred Thirty-Four Crore Fifty Lakh"],
  ])("%i is %s", (n, words) => {
    expect(numberInWords(n)).toBe(words);
  });

  it("refuses what is not a whole number of 0 or more", () => {
    for (const n of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2]) {
      expect(() => numberInWords(n)).toThrow(`Not a whole number: ${n}`);
    }
  });
});

describe("taka in words", () => {
  it.each([
    [0, "Zero Taka Only"],
    [1, "One Poisha Only"],
    [50, "Fifty Poisha Only"],
    [100, "One Taka Only"],
    [22_500, "Two Hundred Twenty-Five Taka Only"],
    [27_700, "Two Hundred Seventy-Seven Taka Only"],
    [4_550, "Forty-Five Taka and Fifty Poisha Only"],
    [115_005, "One Thousand One Hundred Fifty Taka and Five Poisha Only"],
    [10_000_000, "One Lakh Taka Only"],
    [
      MAX_SALE_TOTAL,
      "Ninety-Nine Crore Ninety-Nine Lakh Ninety-Nine Thousand Nine Hundred Ninety-Nine Taka and Ninety-Nine Poisha Only",
    ],
  ])("%i poisha is %s", (amount, words) => {
    expect(takaInWords(amount)).toBe(words);
  });

  it("refuses what is not an amount", () => {
    for (const n of [-1, 0.5, Number.NaN]) {
      expect(() => takaInWords(n)).toThrow(`Not an amount: ${n}`);
    }
  });
});
