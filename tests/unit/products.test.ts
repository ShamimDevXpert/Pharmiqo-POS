import { describe, expect, it } from "vitest";
import { barcodeProblem, gtinCheckDigit, needsTypedSku } from "@/lib/barcode";
import { marginBp, productLabel } from "@/lib/products";

describe("barcode rules", () => {
  it("computes GS1 check digits", () => {
    expect(gtinCheckDigit("400638133393")).toBe(1); // EAN-13
    expect(gtinCheckDigit("7351353")).toBe(7); // EAN-8
    expect(gtinCheckDigit("03600029145")).toBe(2); // UPC-A
    expect(() => gtinCheckDigit("12a")).toThrow(RangeError);
  });

  it("accepts and refuses codes per type", () => {
    expect(barcodeProblem("c128", "Ab-1_2.3")).toBeNull();
    expect(barcodeProblem("c128", "has space")).not.toBeNull();
    expect(barcodeProblem("c128", "-lead")).not.toBeNull();
    expect(barcodeProblem("c128", "x".repeat(41))).not.toBeNull();
    expect(barcodeProblem("c39", "ABC-1.2")).toBeNull();
    expect(barcodeProblem("c39", "abc")).toMatch(/Code 39/);
    expect(barcodeProblem("c39", "A_B")).toMatch(/Code 39/);
    expect(barcodeProblem("ean13", "4006381333931")).toBeNull();
    expect(barcodeProblem("ean13", "4006381333932")).toMatch(/check digit/);
    expect(barcodeProblem("ean13", "400638133393")).toMatch(/13 digits/);
    expect(barcodeProblem("ean8", "73513537")).toBeNull();
    expect(barcodeProblem("ean8", "73513538")).toMatch(/check digit/);
    expect(barcodeProblem("upca", "036000291452")).toBeNull();
    expect(barcodeProblem("upca", "03600029145X")).toMatch(/12 digits/);
  });

  it("knows which types need a typed SKU", () => {
    expect(["c128", "c39", "ean13", "ean8", "upca"].map((t) => needsTypedSku(t as "c128"))).toEqual(
      [false, false, true, true, true],
    );
  });
});

describe("product helpers", () => {
  it("margin over cost in basis points, integer maths, half away from zero", () => {
    expect(marginBp(80, 120)).toBe(5000);
    expect(marginBp(120, 80)).toBe(-3333);
    expect(marginBp(3, 4)).toBe(3333);
    expect(marginBp(3, 5)).toBe(6667);
    expect(marginBp(300, 200)).toBe(-3333);
    expect(marginBp(600, 500)).toBe(-1667);
    expect(marginBp(100, 100)).toBe(0);
    expect(marginBp(null, 100)).toBeNull();
    expect(marginBp(0, 100)).toBeNull();
    expect(marginBp(1, 99_999_999_999)).toBe(999999999980000);
  });

  it("labels a product with its strength", () => {
    expect(productLabel({ name: "Napa", strength: "500 mg" })).toBe("Napa 500 mg");
    expect(productLabel({ name: "Cotton", strength: null })).toBe("Cotton");
  });
});
