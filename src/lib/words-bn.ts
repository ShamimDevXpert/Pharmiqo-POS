/** An amount in words in Bangla (D74, D107), e.g. 22_500 poisha → "দুইশ পঁচিশ টাকা মাত্র". */
import type { Poisha } from "@/lib/money";

// Bangla has its own word for every number up to 99.
const WORDS = (
  "শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয় " +
  "দশ এগারো বারো তেরো চৌদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ " +
  "বিশ একুশ বাইশ তেইশ চব্বিশ পঁচিশ ছাব্বিশ সাতাশ আটাশ ঊনত্রিশ " +
  "ত্রিশ একত্রিশ বত্রিশ তেত্রিশ চৌত্রিশ পঁয়ত্রিশ ছত্রিশ সাঁইত্রিশ আটত্রিশ ঊনচল্লিশ " +
  "চল্লিশ একচল্লিশ বিয়াল্লিশ তেতাল্লিশ চুয়াল্লিশ পঁয়তাল্লিশ ছেচল্লিশ সাতচল্লিশ আটচল্লিশ ঊনপঞ্চাশ " +
  "পঞ্চাশ একান্ন বায়ান্ন তিপ্পান্ন চুয়ান্ন পঞ্চান্ন ছাপ্পান্ন সাতান্ন আটান্ন ঊনষাট " +
  "ষাট একষট্টি বাষট্টি তেষট্টি চৌষট্টি পঁয়ষট্টি ছেষট্টি সাতষট্টি আটষট্টি ঊনসত্তর " +
  "সত্তর একাত্তর বাহাত্তর তিয়াত্তর চুয়াত্তর পঁচাত্তর ছিয়াত্তর সাতাত্তর আটাত্তর ঊনআশি " +
  "আশি একাশি বিরাশি তিরাশি চুরাশি পঁচাশি ছিয়াশি সাতাশি অষ্টাশি ঊননব্বই " +
  "নব্বই একানব্বই বিরানব্বই তিরানব্বই চুরানব্বই পঁচানব্বই ছিয়ানব্বই সাতানব্বই আটানব্বই নিরানব্বই"
).split(" ");

export function numberInWordsBn(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Not a whole number: ${n}`);
  if (n < 100) return WORDS[n]!;
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor(n / 100_000) % 100;
  const thousand = Math.floor(n / 1000) % 100;
  const hundred = Math.floor(n / 100) % 10;
  if (crore) parts.push(`${numberInWordsBn(crore)} কোটি`);
  if (lakh) parts.push(`${WORDS[lakh]} লাখ`);
  if (thousand) parts.push(`${WORDS[thousand]} হাজার`);
  if (hundred) parts.push(`${WORDS[hundred]}শ`);
  if (n % 100) parts.push(WORDS[n % 100]!);
  return parts.join(" ");
}

export function takaInWordsBn(amount: Poisha): string {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new RangeError(`Not an amount: ${amount}`);
  const taka = Math.floor(amount / 100);
  const poisha = amount % 100;
  if (!poisha) return `${numberInWordsBn(taka)} টাকা মাত্র`;
  if (!taka) return `${numberInWordsBn(poisha)} পয়সা মাত্র`;
  return `${numberInWordsBn(taka)} টাকা ${numberInWordsBn(poisha)} পয়সা মাত্র`;
}
