import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import type { FieldSpec } from "@/components/settings/fields";
import { RecordDialog } from "@/components/settings/record-dialog";
import { SettingsForm } from "@/components/settings/settings-form";
import {
  Badge,
  readListQuery,
  SettingsList,
  type SearchParams,
} from "@/components/settings/settings-list";
import { DeleteButton } from "@/components/ui/delete-button";
import { t } from "@/lib/i18n";
import { LABEL_LAYOUT_IDS } from "@/lib/labels";
import { requireStaffWith } from "@/server/auth/page-guard";
import { labelSetup, listLabelLayouts } from "@/server/domain/label-layouts";
import { getBusiness } from "@/server/domain/settings";

export const metadata: Metadata = { title: "Barcode settings" };
export const dynamic = "force-dynamic";

const mm = (tenths: number) => String(tenths / 10);

export default async function BarcodeSettingsPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const { q, notice } = await readListQuery(props.searchParams);
  const [data, business, setup] = await Promise.all([
    listLabelLayouts(ctx, q),
    getBusiness(ctx),
    labelSetup(ctx.organization.id),
  ]);
  const size = (key: string, label: string, required = false): FieldSpec => ({
    key,
    label,
    required,
    max: 5,
    inputMode: "decimal",
  });
  const sheet = { when: { key: "kind", is: "sheet" } };
  const fields: FieldSpec[] = [
    { key: "name", label: t("settings.field.name"), required: true, max: 60 },
    {
      key: "kind",
      label: t("settings.barcode.kind"),
      type: "select",
      options: [
        { value: "roll", label: t("settings.barcode.roll") },
        { value: "sheet", label: t("settings.barcode.sheet") },
      ],
    },
    size("labelW", t("settings.barcode.labelW"), true),
    size("labelH", t("settings.barcode.labelH"), true),
    { ...size("cols", t("settings.barcode.cols"), true), inputMode: "numeric", ...sheet },
    { ...size("rows", t("settings.barcode.rows"), true), inputMode: "numeric", ...sheet },
    { ...size("marginTop", t("settings.barcode.marginTop")), ...sheet },
    { ...size("marginLeft", t("settings.barcode.marginLeft")), ...sheet },
    { ...size("gapX", t("settings.barcode.gapX")), ...sheet },
    { ...size("gapY", t("settings.barcode.gapY")), ...sheet },
  ];
  const dialog = {
    endpoint: "/api/v1/settings/label-layouts",
    listHref: "/settings/barcode",
    fields,
  };
  return (
    <SettingsList
      title={t("settings.barcode")}
      intro={t("settings.barcode.intro")}
      path="/settings/barcode"
      tableId="label-table"
      exportPath="/api/v1/settings/label-layouts/export"
      q={q}
      notice={notice}
      total={data.total}
      empty={t("settings.barcode.empty")}
      add={
        <RecordDialog
          {...dialog}
          title={t("settings.barcode.add")}
          addLabel={t("settings.barcode.add")}
          initial={{
            name: "",
            kind: "roll",
            labelW: "",
            labelH: "",
            cols: "",
            rows: "",
            marginTop: "0",
            marginLeft: "0",
            gapX: "0",
            gapY: "0",
          }}
        />
      }
      columns={[
        { key: "name", labelKey: "settings.field.name", sort: "name" },
        { key: "kind", labelKey: "settings.barcode.kind", sort: null },
        { key: "size", labelKey: "settings.barcode.size", sort: null },
        { key: "count", labelKey: "settings.barcode.perPage", sort: null, right: true },
      ]}
      rows={data.items.map((l) => ({
        id: l.id,
        cells: [
          <span key="n" className="flex flex-wrap items-center gap-1.5">
            {l.name}
            {setup.preset === l.id && <Badge tone="info">{t("settings.default")}</Badge>}
          </span>,
          t(l.kind === "roll" ? "settings.barcode.roll" : "settings.barcode.sheet"),
          `${mm(l.labelW)} × ${mm(l.labelH)} mm`,
          l.cols * l.rows,
        ],
        actions: (
          <>
            <RecordDialog
              {...dialog}
              record={l}
              title={t("settings.barcode.edit")}
              initial={{
                name: l.name,
                kind: l.kind,
                labelW: mm(l.labelW),
                labelH: mm(l.labelH),
                cols: String(l.cols),
                rows: String(l.rows),
                marginTop: mm(l.marginTop),
                marginLeft: mm(l.marginLeft),
                gapX: mm(l.gapX),
                gapY: mm(l.gapY),
              }}
            />
            <DeleteButton
              id={l.id}
              name={l.name}
              endpoint={`/api/v1/settings/label-layouts/${l.id}`}
              confirmText={t("settings.deleteConfirm", { name: l.name })}
              afterHref="/settings/barcode?deleted=1"
            />
          </>
        ),
      }))}
    >
      <SettingsForm
        endpoint="/api/v1/settings/barcode"
        updatedAt={business.updatedAt}
        initial={{ defaultLabelLayout: setup.preset }}
        sections={[
          {
            title: t("settings.barcode.preset"),
            intro: t("settings.barcode.presetIntro"),
            fields: [
              {
                key: "defaultLabelLayout",
                label: t("labels.layout.label"),
                type: "select",
                options: [
                  ...LABEL_LAYOUT_IDS.map((id) => ({
                    value: id as string,
                    label: t(`labels.layout.${id}`),
                  })),
                  ...setup.own.map((s) => ({ value: s.id, label: s.name })),
                ],
              },
            ],
          },
        ]}
      />
    </SettingsList>
  );
}
