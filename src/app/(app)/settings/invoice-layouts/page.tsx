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
import { RECEIPT_FLAGS } from "@/lib/receipt-layout";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listInvoiceLayouts } from "@/server/domain/invoice-layouts";

export const metadata: Metadata = { title: "Invoice settings" };
export const dynamic = "force-dynamic";

export default async function InvoiceLayoutsPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const { q, notice } = await readListQuery(props.searchParams);
  const data = await listInvoiceLayouts(ctx, q);
  const fields: FieldSpec[] = [
    { key: "name", label: t("settings.field.name"), required: true, max: 60, wide: true },
    {
      key: "headerText",
      label: t("settings.field.headerText"),
      type: "textarea",
      max: 200,
      wide: true,
      hint: t("settings.field.headerTextHint"),
    },
    {
      key: "footerText",
      label: t("settings.field.footerText"),
      type: "textarea",
      max: 300,
      wide: true,
      hint: t("settings.field.footerTextHint"),
    },
    ...RECEIPT_FLAGS.map((key): FieldSpec => ({
      key,
      label: t(`settings.invoice.${key}`),
      type: "check",
    })),
    {
      key: "isDefault",
      label: t("settings.invoice.isDefault"),
      type: "check",
      hint: t("settings.invoice.isDefaultHint"),
      wide: true,
    },
  ];
  const dialog = {
    endpoint: "/api/v1/settings/invoice-layouts",
    listHref: "/settings/invoice-layouts",
    fields,
  };
  return (
    <SettingsList
      title={t("settings.invoice")}
      intro={t("settings.invoice.intro")}
      path="/settings/invoice-layouts"
      tableId="invoice-table"
      exportPath="/api/v1/settings/invoice-layouts/export"
      q={q}
      notice={notice}
      total={data.total}
      empty={t("settings.invoice.empty")}
      add={
        <RecordDialog
          {...dialog}
          title={t("settings.invoice.add")}
          addLabel={t("settings.invoice.add")}
          initial={{
            name: "",
            headerText: "",
            footerText: "",
            ...Object.fromEntries(RECEIPT_FLAGS.map((f) => [f, true])),
            isDefault: data.total === 0,
          }}
        />
      }
      columns={[
        { key: "name", labelKey: "settings.field.name", sort: "name" },
        { key: "header", labelKey: "settings.field.headerText", sort: null },
        { key: "footer", labelKey: "settings.field.footerText", sort: null },
        { key: "used", labelKey: "settings.invoice.usedBy", sort: null },
      ]}
      rows={data.items.map((l) => ({
        id: l.id,
        cells: [
          l.name,
          l.headerText,
          l.footerText,
          <span key="u" className="flex flex-wrap items-center gap-1.5">
            {l.isDefault && <Badge tone="info">{t("settings.default")}</Badge>}
            {l.locations > 0 && t("settings.invoice.locations", { n: String(l.locations) })}
          </span>,
        ],
        actions: (
          <>
            <RecordDialog
              {...dialog}
              record={l}
              title={t("settings.invoice.edit")}
              initial={{
                name: l.name,
                headerText: l.headerText ?? "",
                footerText: l.footerText ?? "",
                ...Object.fromEntries(RECEIPT_FLAGS.map((f) => [f, l[f]])),
                isDefault: l.isDefault,
              }}
            />
            <DeleteButton
              id={l.id}
              name={l.name}
              endpoint={`/api/v1/settings/invoice-layouts/${l.id}`}
              confirmText={t("settings.deleteConfirm", { name: l.name })}
              afterHref="/settings/invoice-layouts?deleted=1"
            />
          </>
        ),
      }))}
    />
  );
}
