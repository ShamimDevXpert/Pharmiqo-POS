import { t } from "@/lib/i18n";
import { LABEL_PAD_X, LABEL_PAD_Y, perPage, type LabelField, type LabelLayout } from "@/lib/labels";

export type LabelArt = {
  /** Product id: one entry per row, repeated `quantity` times on the sheets. */
  id: string;
  /** The row's batch, when its expiry date and lot may be printed (D54). */
  batchId?: string;
  /** "EXP 03-01-2027 · LOT A12", or empty. */
  batchLine: string;
  name: string;
  sku: string;
  /** Formatted selling price, e.g. "৳12.00". */
  price: string;
  /** SVG path of the bars in module units, 10 units tall, quiet zones included in the width. */
  path: string;
  widthModules: number;
  /** Printed width of the symbol in millimetres. */
  widthMm: number;
  quantity: number;
};

const mm = (n: number) => `${n}mm`;
const oneLine = {
  maxWidth: "100%",
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
} as const;

function Label(props: { art: LabelArt; fields: LabelField[]; business: string }) {
  const { art, fields } = props;
  return (
    <div
      data-label={art.sku}
      className="label-cell outline outline-1 outline-dashed outline-slate-300"
      style={{
        boxSizing: "border-box",
        padding: `${mm(LABEL_PAD_Y)} ${mm(LABEL_PAD_X)}`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        overflow: "hidden",
        color: "#000",
        background: "#fff",
        lineHeight: 1.15,
        textAlign: "center",
      }}
    >
      {fields.includes("business") && (
        <div data-part="business" style={{ ...oneLine, fontSize: "0.85em" }}>
          {props.business}
        </div>
      )}
      {fields.includes("name") && (
        <div data-part="name" style={{ ...oneLine, fontWeight: 700 }}>
          {art.name}
        </div>
      )}
      {/* Never squeezed away by the text lines: bars under 5 mm are hard to aim a scanner at. */}
      <svg
        role="img"
        aria-label={t("labels.barcodeOf", { sku: art.sku })}
        viewBox={`0 0 ${art.widthModules} 10`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        style={{ width: mm(art.widthMm), flex: "1 1 0", minHeight: "5mm", display: "block" }}
      >
        <path d={art.path} fill="#000" />
      </svg>
      {fields.includes("sku") && (
        <div
          data-part="sku"
          style={{ ...oneLine, fontSize: "0.9em", letterSpacing: "0.06em" }}
          className="tabular"
        >
          {art.sku}
        </div>
      )}
      {art.batchLine && (
        <div data-part="batch" style={{ ...oneLine, fontSize: "0.85em", fontWeight: 600 }}>
          {art.batchLine}
        </div>
      )}
      {fields.includes("price") && (
        <div data-part="price" style={{ ...oneLine, fontWeight: 700, fontSize: "1.15em" }}>
          {art.price}
        </div>
      )}
    </div>
  );
}

/**
 * The stickers laid out on pages at their real size. On screen the pages are shown on a grey
 * desk with dashed cut lines; in print only the stickers remain (see the preview page's CSS).
 */
export function LabelSheets(props: {
  layout: LabelLayout;
  arts: LabelArt[];
  fields: LabelField[];
  business: string;
  start: number;
}) {
  const { layout } = props;
  const cells: (LabelArt | null)[] = Array.from({ length: props.start - 1 }, () => null);
  for (const art of props.arts) for (let i = 0; i < art.quantity; i++) cells.push(art);
  const size = perPage(layout);
  const pages: (LabelArt | null)[][] = [];
  for (let i = 0; i < cells.length; i += size) pages.push(cells.slice(i, i + size));

  return (
    // Focusable so that keyboard users can scroll a sheet wider than the screen.
    <div
      role="group"
      aria-label={t("labels.pages")}
      tabIndex={0}
      className="label-pages flex flex-col items-start gap-4 overflow-x-auto rounded-lg bg-slate-200 p-4"
    >
      {pages.map((page, n) => (
        <section
          key={n}
          aria-label={t("labels.sheet", { n: String(n + 1) })}
          className="label-page shrink-0 bg-white shadow"
          style={{
            boxSizing: "border-box",
            width: mm(layout.pageW),
            height: mm(layout.pageH),
            paddingTop: mm(layout.marginTop),
            paddingLeft: mm(layout.marginLeft),
            display: "grid",
            gridTemplateColumns: `repeat(${layout.cols}, ${mm(layout.labelW)})`,
            gridAutoRows: mm(layout.labelH),
            columnGap: mm(layout.gapX),
            rowGap: mm(layout.gapY),
            alignContent: "start",
            overflow: "hidden",
            fontSize: `${6.5 * layout.scale}pt`,
          }}
        >
          {page.map((art, i) =>
            art ? (
              <Label key={i} art={art} fields={props.fields} business={props.business} />
            ) : (
              <div key={i} aria-hidden />
            ),
          )}
        </section>
      ))}
    </div>
  );
}
