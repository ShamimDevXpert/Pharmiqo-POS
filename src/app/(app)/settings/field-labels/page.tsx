import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { SettingsForm } from "@/components/settings/settings-form";
import { SettingsHeading } from "@/components/settings/settings-list";
import { CUSTOM_FIELD_KEYS, CUSTOM_FIELD_OWNERS } from "@/lib/custom-fields";
import { t } from "@/lib/i18n";
import { requireStaffWith } from "@/server/auth/page-guard";
import { getBusiness } from "@/server/domain/settings";

export const metadata: Metadata = { title: "Extra fields" };
export const dynamic = "force-dynamic";

export default async function FieldLabelsPage() {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const b = await getBusiness(ctx);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <SettingsHeading title={t("settings.fields")} intro={t("settings.fields.intro")} />
      <SettingsForm
        endpoint="/api/v1/settings/field-labels"
        updatedAt={b.updatedAt}
        initial={Object.fromEntries(
          CUSTOM_FIELD_OWNERS.flatMap((o) =>
            CUSTOM_FIELD_KEYS.map((k) => [`${o}.${k}`, b.fieldLabels[o]?.[k] ?? ""]),
          ),
        )}
        sections={CUSTOM_FIELD_OWNERS.map((o) => ({
          title: t(`settings.fields.${o}`),
          fields: CUSTOM_FIELD_KEYS.map((k, i) => ({
            key: `${o}.${k}`,
            label: t("settings.fields.nth", { n: String(i + 1) }),
            max: 40,
          })),
        }))}
      />
    </div>
  );
}
