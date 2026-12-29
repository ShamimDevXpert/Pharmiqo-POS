import { ActionDialog } from "@/components/ui/action-dialog";
import { t } from "@/lib/i18n";
import { positionText } from "@/lib/stock-documents";
import type { BranchPosition } from "@/server/domain/product-positions";

/** D119: the rack, row and position of one product at every location of the user. */
export function PositionSection(props: {
  productId: string;
  productName: string;
  positions: BranchPosition[];
  /** The product's general shelf text, used where a location has none of its own. */
  general: string | null;
  mayEdit: boolean;
}) {
  const parts = [
    ["rack", "position.rack"],
    ["rowName", "position.row"],
    ["position", "position.position"],
  ] as const;
  return (
    <section
      aria-labelledby="position-heading"
      className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6"
    >
      <h2 id="position-heading" className="text-lg font-semibold text-navy">
        {t("position.heading")}
      </h2>
      <p className="mt-1 text-sm text-muted">{t("position.intro")}</p>
      <ul className="mt-3 divide-y divide-line/70">
        {props.positions.map((p) => (
          <li
            key={p.branchId}
            data-position={p.branchName}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
          >
            <span className="min-w-0">
              <span className="block font-medium">{p.branchName}</span>
              <span className="text-muted">
                {positionText(p)
                  ? parts
                      .filter(([k]) => p[k])
                      .map(([k, label]) => `${t(label)} ${p[k]}`)
                      .join(" · ")
                  : (props.general ?? t("position.none"))}
              </span>
            </span>
            {props.mayEdit && (
              <ActionDialog
                compact
                label={t("position.set")}
                name={p.branchName}
                title={`${props.productName}: ${p.branchName}`}
                hint={t("position.hint")}
                submit={t("common.save")}
                endpoint={`/api/v1/products/${props.productId}/position`}
                extra={{ branchId: p.branchId }}
                fields={parts.map(([key, label]) => ({ key, label: t(label), max: 30 }))}
                initial={{
                  rack: p.rack ?? "",
                  rowName: p.rowName ?? "",
                  position: p.position ?? "",
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
