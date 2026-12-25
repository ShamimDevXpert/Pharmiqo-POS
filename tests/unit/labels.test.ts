import { describe, expect, it } from "vitest";
import {
  barcodeFit,
  labelBatchLine,
  LABEL_LAYOUT_IDS,
  LABEL_LAYOUTS,
  labelRequestQuery,
  MIN_MODULE_MM,
  pagesNeeded,
  parseLabelRequest,
  perPage,
} from "@/lib/labels";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("label stock", () => {
  it.each(LABEL_LAYOUT_IDS)("%s fills its page exactly", (layoutId) => {
    const l = LABEL_LAYOUTS[layoutId];
    const width = 2 * l.marginLeft + l.cols * l.labelW + (l.cols - 1) * l.gapX;
    const height = 2 * l.marginTop + l.rows * l.labelH + (l.rows - 1) * l.gapY;
    expect(width).toBeCloseTo(l.pageW, 6);
    expect(height).toBeCloseTo(l.pageH, 6);
  });

  it("counts stickers and pages", () => {
    expect(LABEL_LAYOUT_IDS.map((k) => perPage(LABEL_LAYOUTS[k]))).toEqual([1, 1, 65, 40, 24]);
    const sheet = LABEL_LAYOUTS["a4-65"];
    expect(pagesNeeded(sheet, 0, 1)).toBe(0);
    expect(pagesNeeded(sheet, 65, 1)).toBe(1);
    expect(pagesNeeded(sheet, 66, 1)).toBe(2);
    expect(pagesNeeded(sheet, 2, 64)).toBe(1);
    expect(pagesNeeded(sheet, 3, 64)).toBe(2);
    expect(pagesNeeded(LABEL_LAYOUTS["roll-38x25"], 7, 1)).toBe(7);
  });

  it("sizes the bars to the sticker and flags a symbol that is too dense", () => {
    const small = LABEL_LAYOUTS["roll-38x25"];
    // EAN-13: 95 modules + 2 × 11 quiet = 117 → 35 mm / 117 ≈ 0.299 mm per module.
    const ean = barcodeFit(small, 117);
    expect(ean.moduleMm).toBeCloseTo(35 / 117, 6);
    expect(ean.widthMm).toBeCloseTo(35, 6);
    expect(ean.tooDense).toBe(false);
    // A short symbol is not stretched past 0.5 mm per module.
    expect(barcodeFit(small, 40)).toMatchObject({ moduleMm: 0.5, widthMm: 20, tooDense: false });
    // 35 mm / 0.19 mm ≈ 184.2 modules is the limit on this sticker.
    expect(barcodeFit(small, 184).tooDense).toBe(false);
    expect(barcodeFit(small, 185).tooDense).toBe(true);
    expect(barcodeFit(small, 185).moduleMm).toBeLessThan(MIN_MODULE_MM);
    expect(barcodeFit(LABEL_LAYOUTS["a4-24"], 185).tooDense).toBe(false);
  });
});

describe("label request in the URL", () => {
  it("uses defaults for an empty request", () => {
    expect(parseLabelRequest({})).toEqual({
      request: {
        items: [],
        layout: "roll-38x25",
        fields: ["name", "price", "sku", "expiry"],
        start: 1,
      },
      problems: [],
    });
    expect(labelRequestQuery(parseLabelRequest({}).request)).toBe("");
  });

  it("round-trips a full request", () => {
    const request = {
      items: [
        { id: id(1), quantity: 3 },
        { id: id(2), quantity: 500 },
      ],
      layout: "a4-40" as const,
      fields: ["name" as const, "business" as const],
      start: 17,
    };
    const query = labelRequestQuery(request);
    const back = parseLabelRequest(Object.fromEntries(new URLSearchParams(query)));
    expect(back).toEqual({ request, problems: [] });
  });

  it("keeps 'show nothing' apart from the default", () => {
    expect(parseLabelRequest({ show: "" }).request.fields).toEqual([]);
    expect(parseLabelRequest({ show: "sku,bogus,name" }).request.fields).toEqual(["name", "sku"]);
    const query = labelRequestQuery({ items: [], layout: "roll-38x25", fields: [], start: 1 });
    expect(new URLSearchParams(query).get("show")).toBe("");
  });

  it("drops what it cannot use and says so", () => {
    const r = parseLabelRequest({
      items: `${id(1)}:2,not-an-id:3,${id(2)}:abc,${id(3)}:-1,${id(4)}:0,${id(1).toUpperCase()}:1,,${id(5)}:1.5`,
      layout: "a3",
      start: "9",
    });
    // The same product twice is added up; ids are case-insensitive.
    expect(r.request.items).toEqual([{ id: id(1), quantity: 3 }]);
    expect(r.request.layout).toBe("roll-38x25");
    expect(r.request.start).toBe(1); // rolls have no start position
    expect(r.problems.sort()).toEqual(["items", "quantity"]);
  });

  it("clamps to 500 per product, 1000 labels and 50 products", () => {
    const perProduct = parseLabelRequest({ items: `${id(1)}:501` });
    expect(perProduct.request.items).toEqual([{ id: id(1), quantity: 500 }]);
    expect(perProduct.problems).toEqual(["quantity"]);

    const total = parseLabelRequest({ items: `${id(1)}:500,${id(2)}:400,${id(3)}:400,${id(4)}:5` });
    expect(total.request.items).toEqual([
      { id: id(1), quantity: 500 },
      { id: id(2), quantity: 400 },
      { id: id(3), quantity: 100 },
    ]);
    expect(total.problems).toEqual(["tooManyLabels"]);

    const many = parseLabelRequest({
      items: Array.from({ length: 52 }, (_, i) => `${id(i + 1)}:1`).join(","),
    });
    expect(many.request.items).toHaveLength(50);
    expect(many.problems).toEqual(["tooManyProducts"]);
  });

  it("carries a batch per row and keeps rows of one product apart by batch (D54)", () => {
    const request = {
      items: [
        { id: id(1), quantity: 3, batchId: id(11) },
        { id: id(1), quantity: 2, batchId: id(12) },
        { id: id(1), quantity: 4 },
        { id: id(2), quantity: 1 },
      ],
      layout: "roll-38x25" as const,
      fields: ["name" as const, "expiry" as const, "lot" as const],
      start: 1,
    };
    const query = labelRequestQuery(request);
    expect(new URLSearchParams(query).get("items")).toBe(
      `${id(1)}:3:${id(11)},${id(1)}:2:${id(12)},${id(1)}:4,${id(2)}:1`,
    );
    expect(parseLabelRequest(Object.fromEntries(new URLSearchParams(query)))).toEqual({
      request,
      problems: [],
    });
    // The same product and batch twice is added up; another batch is another row.
    const merged = parseLabelRequest({
      items: `${id(1)}:1:${id(11)},${id(1)}:2:${id(11).toUpperCase()},${id(1)}:5`,
    });
    expect(merged.request.items).toEqual([
      { id: id(1), quantity: 3, batchId: id(11) },
      { id: id(1), quantity: 5 },
    ]);
    // Ids are case-insensitive and come back in lower case.
    const hex = "0abcdef0-0000-4000-8000-00000000000a";
    const cased = parseLabelRequest({
      items: `${hex}:1:${hex.toUpperCase()},${hex.toUpperCase()}:2:${hex}`,
    });
    expect(cased.request.items).toEqual([{ id: hex, quantity: 3, batchId: hex }]);
    // A batch that is not an id, an empty batch and a fourth piece are dropped whole.
    const bad = parseLabelRequest({
      items: `${id(1)}:1:lot-7,${id(2)}:1:,${id(3)}:1:${id(11)}:x,${id(4)}:1`,
    });
    expect(bad.request.items).toEqual([{ id: id(4), quantity: 1 }]);
    expect(bad.problems).toEqual(["items"]);
    // Limits count rows: 500 per row.
    const rows = parseLabelRequest({ items: `${id(1)}:501:${id(11)},${id(1)}:400` });
    expect(rows.request.items).toEqual([
      { id: id(1), quantity: 500, batchId: id(11) },
      { id: id(1), quantity: 400 },
    ]);
    expect(rows.problems).toEqual(["quantity"]);
  });

  it("writes the batch line of a sticker", () => {
    const batch = { lotNumber: "A12", expiryDate: "2027-01-03" };
    expect(labelBatchLine(["expiry", "lot"], batch)).toBe("EXP 03-01-2027 · LOT A12");
    expect(labelBatchLine(["lot", "expiry"], batch)).toBe("EXP 03-01-2027 · LOT A12");
    expect(labelBatchLine(["expiry"], batch)).toBe("EXP 03-01-2027");
    expect(labelBatchLine(["lot"], batch)).toBe("LOT A12");
    expect(labelBatchLine(["name", "sku"], batch)).toBe("");
    expect(labelBatchLine(["expiry", "lot"], { lotNumber: null, expiryDate: null })).toBe("");
    expect(labelBatchLine(["expiry", "lot"], { lotNumber: "A12", expiryDate: null })).toBe(
      "LOT A12",
    );
    expect(labelBatchLine(["expiry", "lot"], null)).toBe("");
    expect(labelBatchLine(["expiry", "lot"], undefined)).toBe("");
  });

  it("clamps the start position to the sheet", () => {
    expect(parseLabelRequest({ layout: "a4-24", start: "24" }).request.start).toBe(24);
    expect(parseLabelRequest({ layout: "a4-24", start: "25" }).request.start).toBe(24);
    expect(parseLabelRequest({ layout: "a4-24", start: "0" }).request.start).toBe(1);
    expect(parseLabelRequest({ layout: "a4-24", start: "x" }).request.start).toBe(1);
  });
});
