import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { BranchStatusButton } from "@/components/settings/branch-status-button";
import type { FieldSpec } from "@/components/settings/fields";
import { RecordDialog } from "@/components/settings/record-dialog";
import {
  Badge,
  readListQuery,
  SettingsList,
  type SearchParams,
} from "@/components/settings/settings-list";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { listBranches } from "@/server/domain/branches";
import { invoiceLayoutOptions } from "@/server/domain/invoice-layouts";

export const metadata: Metadata = { title: "Business locations" };
export const dynamic = "force-dynamic";

export default async function BranchesPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("branches.manage");
  if (!ctx) return <Forbidden />;
  const { q, notice } = await readListQuery(props.searchParams);
  const [data, layouts] = await Promise.all([listBranches(ctx, q), invoiceLayoutOptions(ctx)]);
  const fields: FieldSpec[] = [
    { key: "name", label: t("settings.field.name"), required: true, max: 80 },
    { key: "nameBn", label: t("settings.field.nameBn"), max: 80 },
    {
      key: "code",
      label: t("settings.field.code"),
      required: true,
      max: 16,
      hint: t("settings.field.codeHint"),
    },
    { key: "phone", label: t("settings.field.phone"), max: 20, inputMode: "tel" },
    {
      key: "address",
      label: t("settings.field.address"),
      type: "textarea",
      max: 300,
      wide: true,
    },
    {
      key: "invoiceLayoutId",
      label: t("settings.field.invoiceLayout"),
      type: "select",
      options: [
        { value: "", label: t("settings.field.invoiceLayoutDefault") },
        ...layouts.map((l) => ({ value: l.id, label: l.name })),
      ],
    },
  ];
  const dialog = {
    endpoint: "/api/v1/settings/branches",
    listHref: "/settings/branches",
    fields,
  };
  return (
    <SettingsList
      title={t("settings.branches")}
      intro={t("settings.branches.intro")}
      path="/settings/branches"
      tableId="branches-table"
      exportPath="/api/v1/settings/branches/export"
      q={q}
      notice={notice}
      total={data.total}
      empty={t("settings.branches.empty")}
      add={
        <RecordDialog
          {...dialog}
          title={t("settings.branches.add")}
          addLabel={t("settings.branches.add")}
          initial={{ name: "", nameBn: "", code: "", phone: "", address: "", invoiceLayoutId: "" }}
        />
      }
      columns={[
        { key: "name", labelKey: "settings.field.name", sort: "name" },
        { key: "code", labelKey: "settings.field.code", sort: null },
        { key: "phone", labelKey: "settings.field.phone", sort: null },
        { key: "address", labelKey: "settings.field.address", sort: null },
        { key: "layout", labelKey: "settings.field.invoiceLayout", sort: null },
        { key: "status", labelKey: "contacts.col.status", sort: null },
      ]}
      rows={data.items.map((b) => ({
        id: b.id,
        cells: [
          <>
            {b.name}
            {b.nameBn && (
              <span lang="bn" className="block text-xs font-normal text-muted">
                {b.nameBn}
              </span>
            )}
          </>,
          b.code,
          b.phone,
          b.address,
          b.invoiceLayoutName ?? t("settings.default"),
          <Badge key="s" tone={b.isActive ? "on" : "off"}>
            {t(b.isActive ? "contacts.status.active" : "contacts.status.inactive")}
          </Badge>,
        ],
        actions: (
          <>
            <RecordDialog
              {...dialog}
              record={b}
              title={t("settings.branches.edit")}
              initial={{
                name: b.name,
                nameBn: b.nameBn ?? "",
                code: b.code,
                phone: b.phone ?? "",
                address: b.address ?? "",
                invoiceLayoutId: b.invoiceLayoutId ?? "",
              }}
            />
            <BranchStatusButton
              id={b.id}
              name={b.name}
              active={b.isActive}
              updatedAt={b.updatedAt}
            />
          </>
        ),
      }))}
    />
  );
}
