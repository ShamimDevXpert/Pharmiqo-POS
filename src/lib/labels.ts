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

export const LABEL_FIELDS = ["name", "price", "business", "sku"] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];
export const DEFAULT_LABEL_FIELDS: readonly LabelField[] = ["name", "price", "sku"];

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

export type LabelRequest = {
  items: { id: string; quantity: number }[];
  layout: LabelLayoutId;
  fields: LabelField[];
  /** First sticker to print on, for a partly used sheet (1 = top left). Always 1 on rolls. */
  start: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Read a label request from URL parameters. Never throws: anything unusable is dropped or
 * clamped, and `problems` says what was changed so the page can tell the user.
 */
export function parseLabelRequest(params: Record<string, string | undefined>): {
  request: LabelRequest;
  problems: ("items" | "quantity" | "tooManyProducts" | "tooManyLabels")[];
} {
  const problems = new Set<"items" | "quantity" | "tooManyProducts" | "tooManyLabels">();
  const layout = (LABEL_LAYOUT_IDS as readonly string[]).includes(params.layout ?? "")
    ? (params.layout as LabelLayoutId)
    : DEFAULT_LABEL_LAYOUT;
  const fields =
    params.show === undefined
      ? [...DEFAULT_LABEL_FIELDS]
      : LABEL_FIELDS.filter((f) => params.show!.split(",").includes(f));

  const byId = new Map<string, number>();
  for (const part of (params.items ?? "").split(",")) {
    if (!part) continue;
    const [id = "", n = ""] = part.split(":");
    if (!UUID_RE.test(id) || !/^\d{1,6}$/.test(n)) {
      problems.add("items");
      continue;
    }
    const key = id.toLowerCase();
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
  for (const [id, wanted] of byId) {
    const quantity = Math.min(wanted, MAX_LABELS - total);
    if (quantity < wanted) problems.add("tooManyLabels");
    if (quantity > 0) items.push({ id, quantity });
    total += quantity;
  }

  const l = LABEL_LAYOUTS[layout];
  const startRaw = /^\d{1,3}$/.test(params.start ?? "") ? Number(params.start) : 1;
  const start = l.kind === "sheet" ? Math.min(Math.max(startRaw, 1), perPage(l)) : 1;
  return { request: { items, layout, fields, start }, problems: [...problems] };
}

/** The same request as a query string (inverse of `parseLabelRequest`). */
export function labelRequestQuery(r: LabelRequest): string {
  const p = new URLSearchParams();
  if (r.items.length) p.set("items", r.items.map((i) => `${i.id}:${i.quantity}`).join(","));
  if (r.layout !== DEFAULT_LABEL_LAYOUT) p.set("layout", r.layout);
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
