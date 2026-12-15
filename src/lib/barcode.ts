/** Barcode symbologies a product's SKU can be printed in (D01 §4.3; default Code 128). */
export const BARCODE_TYPES = ["c128", "c39", "ean13", "ean8", "upca"] as const;
export type BarcodeType = (typeof BARCODE_TYPES)[number];

export const BARCODE_TYPE_LABELS: Record<BarcodeType, string> = {
  c128: "Code 128 (C128)",
  c39: "Code 39 (C39)",
  ean13: "EAN-13",
  ean8: "EAN-8",
  upca: "UPC-A",
};

/** Scanner-friendly codes: letters or digits first, then letters, digits, - _ . (max 40). */
export const PRODUCT_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_.]{0,39}$/;

const GTIN_LENGTH: Partial<Record<BarcodeType, number>> = { ean13: 13, ean8: 8, upca: 12 };

/** GS1 check digit for the digits that precede it (EAN-13, EAN-8, UPC-A share the rule). */
export function gtinCheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new RangeError("Digits only");
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    // Counting from the right, the nearest digit to the check digit weighs 3.
    const fromRight = body.length - i;
    sum += Number(body[i]) * (fromRight % 2 === 1 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** Types whose SKU cannot be generated: it is the number printed on the pack. */
export function needsTypedSku(type: BarcodeType): boolean {
  return type in GTIN_LENGTH;
}

/** Why `code` cannot be printed as `type`, or null when it can. */
export function barcodeProblem(type: BarcodeType, code: string): string | null {
  if (!PRODUCT_CODE_RE.test(code)) return "Use up to 40 letters, digits, - _ or .";
  const length = GTIN_LENGTH[type];
  if (length) {
    const label = BARCODE_TYPE_LABELS[type];
    if (!new RegExp(`^\\d{${length}}$`).test(code))
      return `${label} needs exactly ${length} digits`;
    if (gtinCheckDigit(code.slice(0, -1)) !== Number(code.slice(-1))) {
      return `The last digit does not match the ${label} check digit`;
    }
    return null;
  }
  if (type === "c39" && !/^[A-Z0-9\-.]+$/.test(code)) {
    return "Code 39 allows capital letters, digits, - and . only";
  }
  return null;
}
