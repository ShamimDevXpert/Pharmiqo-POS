import { describe, expect, it } from "vitest";
import { bn } from "@/lib/i18n/bn";
import { en, type MessageKey } from "@/lib/i18n/en";
import { currentLocale, localName, toLocale } from "@/lib/i18n/locale";
import { numberInWordsBn, takaInWordsBn } from "@/lib/words-bn";

const slots = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort();

describe("the Bangla dictionary (D107)", () => {
  const keys = Object.keys(en) as MessageKey[];
  it("fills the same placeholders as the English text", () => {
    expect(keys.filter((k) => slots(en[k]).join() !== slots(bn[k]).join())).toEqual([]);
  });
  it("has a text for every key, with Latin digits", () => {
    expect(keys.filter((k) => !bn[k].trim() || /[০-৯]/.test(bn[k]))).toEqual([]);
  });
  it("leaves only names, codes and symbols untranslated", () => {
    const same = keys.filter(
      (k) => /[a-z]{3}/i.test(en[k].replace(/\{\w+\}/g, "")) && en[k] === bn[k],
    );
    expect(new Set(same.map((k) => en[k]))).toEqual(
      new Set(["Pharmiqo POS", "Powered by Quantovest", "POS", "SKU"]),
    );
  });
});

describe("the language of a page", () => {
  it("is English outside a request and for anything unknown", () => {
    expect(currentLocale()).toBe("en");
    expect([toLocale("bn"), toLocale("en"), toLocale("xx"), toLocale(null)]).toEqual([
      "bn",
      "en",
      "en",
      "en",
    ]);
    expect(localName({ name: "Main", nameBn: "প্রধান" })).toBe("Main");
  });
});

describe("amounts in Bangla words", () => {
  it("has its own word for every number below 100", () => {
    const words = Array.from({ length: 100 }, (_, n) => numberInWordsBn(n));
    expect(new Set(words).size).toBe(100);
    expect([words[19], words[25], words[59], words[75], words[99]]).toEqual([
      "উনিশ",
      "পঁচিশ",
      "ঊনষাট",
      "পঁচাত্তর",
      "নিরানব্বই",
    ]);
  });
  it("counts in crore, lakh, thousand and hundred", () => {
    expect(takaInWordsBn(22500)).toBe("দুইশ পঁচিশ টাকা মাত্র");
    expect(takaInWordsBn(12_34_567_50)).toBe(
      "বারো লাখ চৌত্রিশ হাজার পাঁচশ সাতষট্টি টাকা পঞ্চাশ পয়সা মাত্র",
    );
    expect(takaInWordsBn(50)).toBe("পঞ্চাশ পয়সা মাত্র");
    expect(takaInWordsBn(0)).toBe("শূন্য টাকা মাত্র");
    expect(numberInWordsBn(1_00_00_000)).toBe("এক কোটি");
    expect(numberInWordsBn(100_00_00_100)).toBe("একশ কোটি একশ");
    expect(() => takaInWordsBn(-1)).toThrow(RangeError);
  });
});
