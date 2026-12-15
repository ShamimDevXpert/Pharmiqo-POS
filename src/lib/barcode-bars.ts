import JsBarcode from "jsbarcode";
import { barcodeProblem, type BarcodeType } from "@/lib/barcode";

const FORMAT: Record<BarcodeType, string> = {
  c128: "CODE128",
  c39: "CODE39",
  ean13: "EAN13",
  ean8: "EAN8",
  upca: "UPC",
};

/** Quiet zone on each side, in modules: EAN-13 asks for 11 on the left, the widest of the supported types. */
export const QUIET_MODULES = 11;

/**
 * Bar pattern of `code` as a string of modules ("1" = bar, "0" = space), without quiet zones.
 * Throws RangeError when the code cannot be encoded in that symbology.
 */
export function barcodeModules(type: BarcodeType, code: string): string {
  const problem = barcodeProblem(type, code);
  if (problem) throw new RangeError(problem);
  const target: { encodings?: { data: string }[] } = {};
  let valid = true;
  JsBarcode(target, code, {
    format: FORMAT[type],
    flat: true,
    valid: (ok: boolean) => {
      valid = ok;
    },
  } as JsBarcode.Options);
  const modules = (target.encodings ?? []).map((e) => e.data).join("");
  // Guard bars start and end every symbol; anything else means the encoder padded or failed.
  const trimmed = modules.replace(/^0+|0+$/g, "");
  if (!valid || !/^1[01]*1$/.test(trimmed)) throw new RangeError("This code cannot be encoded");
  return trimmed;
}

/** Runs of bars as [start, width] in modules, offset by the left quiet zone. */
export function barRuns(modules: string): { x: number; width: number }[] {
  const runs: { x: number; width: number }[] = [];
  for (let i = 0; i < modules.length;) {
    if (modules[i] !== "1") {
      i++;
      continue;
    }
    let j = i;
    while (modules[j] === "1") j++;
    runs.push({ x: QUIET_MODULES + i, width: j - i });
    i = j;
  }
  return runs;
}

/** Total width in modules including both quiet zones. */
export const symbolWidth = (modules: string) => modules.length + 2 * QUIET_MODULES;
