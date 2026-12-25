import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { describe, expect, it } from "vitest";
import type { BarcodeType } from "@/lib/barcode";
import { barcodeModules, barRuns, QUIET_MODULES, symbolWidth } from "@/lib/barcode-bars";

const FORMATS: Record<BarcodeType, BarcodeFormat> = {
  c128: BarcodeFormat.CODE_128,
  c39: BarcodeFormat.CODE_39,
  ean13: BarcodeFormat.EAN_13,
  ean8: BarcodeFormat.EAN_8,
  upca: BarcodeFormat.UPC_A,
};

/** Paint the runs into a greyscale image and read it back with an independent decoder (ZXing). */
function decode(type: BarcodeType, code: string, pxPerModule = 3): string {
  const modules = barcodeModules(type, code);
  const width = symbolWidth(modules) * pxPerModule;
  const height = 40;
  const row = new Uint8ClampedArray(width).fill(255);
  for (const run of barRuns(modules)) {
    row.fill(0, run.x * pxPerModule, (run.x + run.width) * pxPerModule);
  }
  const luminance = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) luminance.set(row, y * width);
  const reader = new MultiFormatReader();
  reader.setHints(
    new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [FORMATS[type]]],
      [DecodeHintType.TRY_HARDER, true],
    ]),
  );
  const result = reader.decode(
    new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, width, height))),
  );
  expect(result.getBarcodeFormat()).toBe(FORMATS[type]);
  return result.getText();
}

describe("barcode bars", () => {
  it.each([
    ["c128", "1001"],
    ["c128", "100234"],
    ["c128", "NAPA-500.x_1"],
    ["c128", "Ab9"],
    ["c39", "ABC-39"],
    ["c39", "1001"],
    ["ean13", "4006381333931"],
    ["ean13", "8941100000014"],
    ["ean8", "73513537"],
    ["upca", "036000291452"],
  ] as [BarcodeType, string][])("%s %s decodes to the same code", (type, code) => {
    expect(decode(type, code)).toBe(code);
  });

  it("matches the published EAN-13 pattern for 4006381333931", () => {
    // 3 guard + 6 × 7 left + 5 centre + 6 × 7 right + 3 guard = 95 modules.
    const m = barcodeModules("ean13", "4006381333931");
    expect(m).toHaveLength(95);
    expect(m.slice(0, 3)).toBe("101");
    expect(m.slice(45, 50)).toBe("01010");
    expect(m.slice(-3)).toBe("101");
    // First data digit 0 with L parity (first digit 4 → LGLLGG): 0001101.
    expect(m.slice(3, 10)).toBe("0001101");
  });

  it("refuses codes that the symbology cannot carry", () => {
    expect(() => barcodeModules("ean13", "4006381333932")).toThrow(RangeError);
    expect(() => barcodeModules("ean8", "123")).toThrow(RangeError);
    expect(() => barcodeModules("c39", "abc")).toThrow(RangeError);
    expect(() => barcodeModules("c128", "has space")).toThrow(RangeError);
  });

  it("describes bars as runs inside the quiet zones", () => {
    const m = barcodeModules("ean8", "73513537");
    const runs = barRuns(m);
    expect(runs[0]).toEqual({ x: QUIET_MODULES, width: 1 });
    const last = runs[runs.length - 1]!;
    expect(last.x + last.width).toBe(QUIET_MODULES + m.length);
    expect(runs.reduce((n, r) => n + r.width, 0)).toBe([...m].filter((c) => c === "1").length);
    expect(symbolWidth(m)).toBe(m.length + 2 * QUIET_MODULES);
  });
});
