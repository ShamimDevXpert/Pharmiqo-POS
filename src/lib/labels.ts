/**
 * Print Labels (D01 §4.7, V01 0:33): sticker stock, limits and the request that the picker and the
 * preview share through the URL. No reference shows the sticker list, so the stock is Pharmiqo's
 * own choice of common sizes. All lengths are millimetres.
 */
export type LabelLayout = {
  /** "roll": one sticker per page (thermal roll). "sheet": a grid on A4. */
  kind: "roll" | "sheet";
  pageW: number;
  pageH: number;
  cols: number;
  rows: number;
  labelW: number;
  labelH: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
  /** Text size relative to the smallest sticker. */
  scale: number;
};

export const LABEL_LAYOUT_IDS = ["roll-38x25", "roll-50x25", "a4-65", "a4-40", "a4-24"] as const;
export type LabelLayoutId = (typeof LABEL_LAYOUT_IDS)[number];

const roll = (w: number, h: number, scale: number): LabelLayout => ({
  kind: "roll",
  pageW: w,
  pageH: h,
  cols: 1,
  rows: 1,
  labelW: w,
  labelH: h,
  marginTop: 0,
  marginLeft: 0,
  gapX: 0,
  gapY: 0,
  scale,
});
const A4 = { kind: "sheet", pageW: 210, pageH: 297 } as const;

export const LABEL_LAYOUTS: Record<LabelLayoutId, LabelLayout> = {
  "roll-38x25": roll(38, 25, 1),
  "roll-50x25": roll(50, 25, 1.1),
  // 5 × 38.1 + 4 × 2.5 + 2 × 4.75 = 210; 13 × 21.2 + 2 × 10.7 = 297.
  "a4-65": {
    ...A4,
    cols: 5,
    rows: 13,
    labelW: 38.1,
    labelH: 21.2,
    marginTop: 10.7,
    marginLeft: 4.75,
    gapX: 2.5,
    gapY: 0,
    scale: 0.9,
  },
  // 4 × 52.5 = 210; 10 × 29.7 = 297.
  "a4-40": {
    ...A4,
    cols: 4,
    rows: 10,
    labelW: 52.5,
    labelH: 29.7,
    marginTop: 0,
    marginLeft: 0,
    gapX: 0,
    gapY: 0,
    scale: 1.2,
  },
  // 3 × 70 = 210; 8 × 37 + 2 × 0.5 = 297.
  "a4-24": {
    ...A4,
    cols: 3,
    rows: 8,
    labelW: 70,
    labelH: 37,
    marginTop: 0.5,
    marginLeft: 0,
    gapX: 0,
    gapY: 0,
    scale: 1.5,
  },
};
export const DEFAULT_LABEL_LAYOUT: LabelLayoutId = "roll-38x25";

/** A sticker the business defined itself in Settings. */
export type LabelStock = { id: string; name: string; layout: LabelLayout };
/** The business's own stickers and the one a new request starts with. */
export type LabelSetup = { own: LabelStock[]; preset: string };
export const BUILT_IN_SETUP: LabelSetup = { own: [], preset: DEFAULT_LABEL_LAYOUT };

/** Stored sizes are tenths of a millimetre; text follows the size of the sticker. */
export function customLabelLayout(r: {
  kind: "roll" | "sheet";
  labelW: number;
  labelH: number;
  cols: number;
  rows: number;
  marginTop: number;
  marginLeft: number;
  gapX: number;
  gapY: number;
}): LabelLayout {
  const w = r.labelW / 10;
  const h = r.labelH / 10;
  const scale = Math.round(Math.min(2, Math.max(0.5, Math.min(w / 38, h / 25))) * 100) / 100;
  if (r.kind === "roll") return roll(w, h, scale);
  return {
    ...A4,
    cols: r.cols,
    rows: r.rows,
    labelW: w,
    labelH: h,
    marginTop: r.marginTop / 10,
    marginLeft: r.marginLeft / 10,
    gapX: r.gapX / 10,
    gapY: r.gapY / 10,
    scale,
  };
}

const isBuiltIn = (id: string): id is LabelLayoutId =>
  (LABEL_LAYOUT_IDS as readonly string[]).includes(id);

/** The sticker with this id, or null when it was deleted (or never existed). */
export function findLabelLayout(id: string, own: LabelStock[]): LabelLayout | null {
  if (isBuiltIn(id)) return LABEL_LAYOUTS[id];
  return own.find((s) => s.id === id)?.layout ?? null;
}

export const LABEL_FIELDS = ["name", "price", "business", "sku", "expiry", "lot"] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];
/** Expiry and lot print only on rows that carry a batch (D54). */
export const DEFAULT_LABEL_FIELDS: readonly LabelField[] = ["name", "price", "sku", "expiry"];

/** Rows in one print; a product takes one row per batch. */
export const MAX_LABEL_PRODUCTS = 50;
export const MAX_LABELS_PER_PRODUCT = 500;
export const MAX_LABELS = 1000;

export const perPage = (l: LabelLayout) => l.cols * l.rows;

/** Blank border inside a sticker, so nothing prints on the die-cut edge. */
export const LABEL_PAD_X = 1.5;
export const LABEL_PAD_Y = 1;
/** Narrowest bar a common 1D scanner reads reliably from a 203 dpi thermal or laser print. */
export const MIN_MODULE_MM = 0.19;
/** Beyond this the bars only waste width. */
export const MAX_MODULE_MM = 0.5;

/** How a symbol of `widthModules` (quiet zones included) fits the sticker. */
export function barcodeFit(layout: LabelLayout, widthModules: number) {
  const available = layout.labelW - 2 * LABEL_PAD_X;
  const moduleMm = Math.min(MAX_MODULE_MM, available / widthModules);
  return {
    moduleMm,
    widthMm: moduleMm * widthModules,
    tooDense: moduleMm < MIN_MODULE_MM,
  };
}

export type LabelItem = {
  /** Product id. */
  id: string;
  quantity: number;
  /** The batch whose expiry date and lot go on these stickers, if any (D54). */
  batchId?: string;
};

export type LabelRequest = {
  items: LabelItem[];
  /** A built-in sticker or the id of one of the business's own. */
  layout: string;
  fields: LabelField[];
  /** First sticker to print on, for a partly used sheet (1 = top left). Always 1 on rolls. */
  start: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Read a label request from URL parameters. Never throws: anything unusable is dropped or
 * clamped, and `problems` says what was changed so the page can tell the user.
 */
export function parseLabelRequest(
  params: Record<string, string | undefined>,
  setup: LabelSetup = BUILT_IN_SETUP,
): {
  request: LabelRequest;
  problems: ("items" | "quantity" | "tooManyProducts" | "tooManyLabels")[];
} {
  const problems = new Set<"items" | "quantity" | "tooManyProducts" | "tooManyLabels">();
  const preset = findLabelLayout(setup.preset, setup.own) ? setup.preset : DEFAULT_LABEL_LAYOUT;
  const layout =
    params.layout && findLabelLayout(params.layout, setup.own) ? params.layout : preset;
  const fields =
    params.show === undefined
      ? [...DEFAULT_LABEL_FIELDS]
      : LABEL_FIELDS.filter((f) => params.show!.split(",").includes(f));

  // One row per product and batch: "<product>:<number>" or "<product>:<number>:<batch>".
  const byId = new Map<string, number>();
  for (const part of (params.items ?? "").split(",")) {
    if (!part) continue;
    const pieces = part.split(":");
    const [id = "", n = "", batch = ""] = pieces;
    if (
      pieces.length > 3 ||
      !UUID_RE.test(id) ||
      !/^\d{1,6}$/.test(n) ||
      (pieces.length === 3 && !UUID_RE.test(batch))
    ) {
      problems.add("items");
      continue;
    }
    const key = `${id}:${batch}`.toLowerCase();
    let quantity = (byId.get(key) ?? 0) + Number(n);
    if (quantity < 1) {
      problems.add("quantity");
      continue;
    }
    if (quantity > MAX_LABELS_PER_PRODUCT) {
      problems.add("quantity");
      quantity = MAX_LABELS_PER_PRODUCT;
    }
    if (!byId.has(key) && byId.size >= MAX_LABEL_PRODUCTS) {
      problems.add("tooManyProducts");
      continue;
    }
    byId.set(key, quantity);
  }
  const items: LabelRequest["items"] = [];
  let total = 0;
  for (const [key, wanted] of byId) {
    const [id = "", batchId = ""] = key.split(":");
    const quantity = Math.min(wanted, MAX_LABELS - total);
    if (quantity < wanted) problems.add("tooManyLabels");
    if (quantity > 0) items.push(batchId ? { id, quantity, batchId } : { id, quantity });
    total += quantity;
  }

  const l = findLabelLayout(layout, setup.own) ?? LABEL_LAYOUTS[DEFAULT_LABEL_LAYOUT];
  const startRaw = /^\d{1,3}$/.test(params.start ?? "") ? Number(params.start) : 1;
  const start = l.kind === "sheet" ? Math.min(Math.max(startRaw, 1), perPage(l)) : 1;
  return { request: { items, layout, fields, start }, problems: [...problems] };
}

/** The same request as a query string (inverse of `parseLabelRequest`). */
export function labelRequestQuery(r: LabelRequest, preset: string = DEFAULT_LABEL_LAYOUT): string {
  const p = new URLSearchParams();
  if (r.items.length)
    p.set(
      "items",
      r.items.map((i) => `${i.id}:${i.quantity}${i.batchId ? `:${i.batchId}` : ""}`).join(","),
    );
  if (r.layout !== preset) p.set("layout", r.layout);
  const fields = LABEL_FIELDS.filter((f) => r.fields.includes(f));
  if (fields.join() !== [...DEFAULT_LABEL_FIELDS].join()) p.set("show", fields.join(","));
  if (r.start > 1) p.set("start", String(r.start));
  return p.toString();
}

/** Sheets (or roll stickers) needed for `labels` stickers starting at position `start`. */
export function pagesNeeded(layout: LabelLayout, labels: number, start: number): number {
  if (labels <= 0) return 0;
  return Math.ceil((labels + start - 1) / perPage(layout));
}

/**
 * The batch line of a sticker: "EXP 03-01-2027 · LOT A12". The expiry date comes first because the
 * line is cut off at the sticker's edge. Empty when there is nothing to print.
 */
export function labelBatchLine(
  fields: readonly LabelField[],
  batch: { lotNumber: string | null; expiryDate: string | null } | null | undefined,
): string {
  if (!batch) return "";
  const parts: string[] = [];
  if (fields.includes("expiry") && batch.expiryDate) {
    const [y = "", m = "", d = ""] = batch.expiryDate.split("-");
    parts.push(`EXP ${d}-${m}-${y}`);
  }
  if (fields.includes("lot") && batch.lotNumber) parts.push(`LOT ${batch.lotNumber}`);
  return parts.join(" · ");
}
