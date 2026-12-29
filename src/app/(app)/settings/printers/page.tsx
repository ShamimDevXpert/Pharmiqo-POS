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
import { requireStaffWith } from "@/server/auth/page-guard";
import { listReceiptPrinters } from "@/server/domain/receipt-printers";

export const metadata: Metadata = { title: "Receipt printers" };
export const dynamic = "force-dynamic";

export default async function PrintersPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const { q, notice } = await readListQuery(props.searchParams);
  const data = await listReceiptPrinters(ctx, q);
  const fields: FieldSpec[] = [
    { key: "name", label: t("settings.field.name"), required: true, max: 60 },
    {
      key: "branchId",
      label: t("settings.printers.location"),
      type: "select",
      required: true,
      options: ctx.branches.map((b) => ({ value: b.id, label: b.name })),
    },
    {
      key: "paper",
      label: t("sales.receipt.paper"),
      type: "select",
      options: [
        { value: "80mm", label: t("sales.receipt.paper80") },
        { value: "a4", label: t("sales.receipt.paperA4") },
      ],
    },
    {
      key: "isDefault",
      label: t("settings.printers.isDefault"),
      type: "check",
      hint: t("settings.printers.isDefaultHint"),
      wide: true,
    },
    {
      key: "autoPrint",
      label: t("settings.printers.autoPrint"),
      type: "check",
      hint: t("settings.printers.autoPrintHint"),
      wide: true,
    },
  ];
  const dialog = {
    endpoint: "/api/v1/settings/receipt-printers",
    listHref: "/settings/printers",
    fields,
  };
  return (
    <SettingsList
      title={t("settings.printers")}
      intro={t("settings.printers.intro")}
      path="/settings/printers"
      tableId="printer-table"
      exportPath="/api/v1/settings/receipt-printers/export"
      q={q}
      notice={notice}
      total={data.total}
      empty={t("settings.printers.empty")}
      add={
        <RecordDialog
          {...dialog}
          title={t("settings.printers.add")}
          addLabel={t("settings.printers.add")}
          initial={{
            name: "",
            branchId: ctx.currentBranch?.id ?? "",
            paper: "80mm",
            isDefault: true,
            autoPrint: false,
          }}
        />
      }
      columns={[
        { key: "name", labelKey: "settings.field.name", sort: "name" },
        { key: "location", labelKey: "settings.printers.location", sort: null },
        { key: "paper", labelKey: "sales.receipt.paper", sort: null },
        { key: "auto", labelKey: "settings.printers.autoPrint", sort: null },
      ]}
      rows={data.items.map((p) => ({
        id: p.id,
        cells: [
          <span key="n" className="flex flex-wrap items-center gap-1.5">
            {p.name}
            {p.isDefault && <Badge tone="info">{t("settings.default")}</Badge>}
          </span>,
          p.branchName,
          t(p.paper === "a4" ? "sales.receipt.paperA4" : "sales.receipt.paper80"),
          t(p.autoPrint ? "common.yes" : "common.no"),
        ],
        actions: (
          <>
            <RecordDialog
              {...dialog}
              record={p}
              title={t("settings.printers.edit")}
              initial={{
                name: p.name,
                branchId: p.branchId,
                paper: p.paper,
                isDefault: p.isDefault,
                autoPrint: p.autoPrint,
              }}
            />
            <DeleteButton
              id={p.id}
              name={p.name}
              endpoint={`/api/v1/settings/receipt-printers/${p.id}`}
              confirmText={t("settings.deleteConfirm", { name: p.name })}
              afterHref="/settings/printers?deleted=1"
            />
          </>
        ),
      }))}
    />
  );
}
