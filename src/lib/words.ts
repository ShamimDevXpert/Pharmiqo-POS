/**
 * D74: an amount in words for receipts, in English with the South Asian grouping used in
 * Bangladesh (crore, lakh, thousand), e.g. 22_500 poisha → "Two Hundred Twenty-Five Taka Only".
 */
import { currentLocale } from "@/lib/i18n/locale";
import type { Poisha } from "@/lib/money";
import { takaInWordsBn } from "@/lib/words-bn";

const ONES = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/** 1 to 99. */
function belowHundred(n: number): string {
  if (n < 20) return ONES[n]!;
  const rest = n % 10;
  return rest ? `${TENS[Math.floor(n / 10)]}-${ONES[rest]}` : TENS[n / 10]!;
}

/** 1 to 999. */
function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`);
  if (rest) parts.push(belowHundred(rest));
  return parts.join(" ");
}

/** A whole number from 0 up, in words with crore, lakh and thousand. */
export function numberInWords(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Not a whole number: ${n}`);
  if (n === 0) return ONES[0]!;
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  let rest = n % 10_000_000;
  // Above 99 crore the crores are themselves counted in lakh and thousand.
  if (crore) parts.push(`${numberInWords(crore)} Crore`);
  const lakh = Math.floor(rest / 100_000);
  rest %= 100_000;
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  const thousand = Math.floor(rest / 1000);
  rest %= 1000;
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (rest) parts.push(belowThousand(rest));
  return parts.join(" ");
}

/** Poisha as "… Taka Only", or "… Taka and … Poisha Only". */
export function takaInWords(amount: Poisha): string {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError(`Not an amount: ${amount}`);
  const taka = Math.floor(amount / 100);
  const poisha = amount % 100;
  if (!poisha) return `${numberInWords(taka)} Taka Only`;
  if (!taka) return `${numberInWords(poisha)} Poisha Only`;
  return `${numberInWords(taka)} Taka and ${numberInWords(poisha)} Poisha Only`;
}

/** The amount in words in the language of the page. */
export const amountInWords = (amount: Poisha): string =>
  currentLocale() === "bn" ? takaInWordsBn(amount) : takaInWords(amount);
