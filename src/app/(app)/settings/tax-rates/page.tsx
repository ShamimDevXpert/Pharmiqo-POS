import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import type { FieldSpec } from "@/components/settings/fields";
import { RecordDialog } from "@/components/settings/record-dialog";
import {
  Badge,
  readListQuery,
  SettingsList,
  type SearchParams,
} from "@/components/settings/settings-list";
import { DeleteButton } from "@/components/ui/delete-button";
import { t } from "@/lib/i18n";
import { formatPercentBp } from "@/lib/percent";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listTaxRates } from "@/server/domain/tax-rates";

export const metadata: Metadata = { title: "Tax rates" };
export const dynamic = "force-dynamic";

export default async function TaxRatesPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const { q, notice } = await readListQuery(props.searchParams);
  const data = await listTaxRates(ctx, q);
  const fields: FieldSpec[] = [
    {
      key: "name",
      label: t("settings.field.name"),
      required: true,
      max: 60,
      placeholder: "VAT",
    },
    {
      key: "ratePercent",
      label: t("settings.field.rate"),
      required: true,
      max: 6,
      inputMode: "decimal",
    },
    {
      key: "isActive",
      label: t("settings.field.inUse"),
      type: "check",
      hint: t("settings.field.inUseHint"),
      wide: true,
    },
  ];
  const dialog = {
    endpoint: "/api/v1/settings/tax-rates",
    listHref: "/settings/tax-rates",
    fields,
  };
  return (
    <SettingsList
      title={t("settings.tax")}
      intro={t("settings.tax.intro")}
      path="/settings/tax-rates"
      tableId="tax-table"
      exportPath="/api/v1/settings/tax-rates/export"
      q={q}
      notice={notice}
      total={data.total}
      empty={t("settings.tax.empty")}
      add={
        <RecordDialog
          {...dialog}
          title={t("settings.tax.add")}
          addLabel={t("settings.tax.add")}
          initial={{ name: "", ratePercent: "", isActive: true }}
        />
      }
      columns={[
        { key: "name", labelKey: "settings.field.name", sort: "name" },
        { key: "rate", labelKey: "settings.field.rate", sort: null, right: true },
        { key: "status", labelKey: "contacts.col.status", sort: null },
      ]}
      rows={data.items.map((r) => ({
        id: r.id,
        cells: [
          r.name,
          `${formatPercentBp(r.rateBp)}%`,
          <span key="s" className="flex gap-1.5">
            <Badge tone={r.isActive ? "on" : "off"}>
              {t(r.isActive ? "contacts.status.active" : "contacts.status.inactive")}
            </Badge>
            {r.isDefault && <Badge tone="info">{t("settings.default")}</Badge>}
          </span>,
        ],
        actions: (
          <>
            <RecordDialog
              {...dialog}
              record={r}
              title={t("settings.tax.edit")}
              initial={{
                name: r.name,
                ratePercent: formatPercentBp(r.rateBp),
                isActive: r.isActive,
              }}
            />
            <DeleteButton
              id={r.id}
              name={r.name}
              endpoint={`/api/v1/settings/tax-rates/${r.id}`}
              confirmText={t("settings.deleteConfirm", { name: r.name })}
              afterHref="/settings/tax-rates?deleted=1"
            />
          </>
        ),
      }))}
    />
  );
}
