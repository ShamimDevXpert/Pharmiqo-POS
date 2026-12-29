import type { Metadata } from "next";
import { Forbidden } from "@/components/forbidden";
import { SettingsForm } from "@/components/settings/settings-form";
import { SettingsHeading } from "@/components/settings/settings-list";
import { ROUND_TO } from "@/lib/charges";
import { t } from "@/lib/i18n";
import { formatPercentBp } from "@/lib/percent";
import { requireStaffWith } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { chargeOptions } from "@/server/domain/charges";
import { getBusiness } from "@/server/domain/settings";

export const metadata: Metadata = { title: "Business settings" };
export const dynamic = "force-dynamic";

export default async function BusinessSettingsPage() {
  const ctx = await requireStaffWith("settings.manage");
  if (!ctx) return <Forbidden />;
  const [b, { taxRates }] = await Promise.all([
    getBusiness(ctx),
    chargeOptions(getDb(), ctx.organization.id),
  ]);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <SettingsHeading title={t("settings.business")} intro={t("settings.business.intro")} />
      <SettingsForm
        endpoint="/api/v1/settings/business"
        updatedAt={b.updatedAt}
        initial={{
          name: b.name,
          nameBn: b.nameBn ?? "",
          address: b.address ?? "",
          phone: b.phone ?? "",
          email: b.email ?? "",
          website: b.website ?? "",
          taxNumber: b.taxNumber ?? "",
          licenseNo: b.licenseNo ?? "",
          expiryAlertDays: String(b.expiryAlertDays),
          roundTo: String(b.roundTo),
          defaultTaxId: b.defaultTaxId ?? "",
        }}
        sections={[
          {
            title: t("settings.business.details"),
            intro: t("settings.business.detailsIntro"),
            fields: [
              { key: "name", label: t("settings.field.businessName"), required: true, max: 120 },
              { key: "nameBn", label: t("settings.field.nameBn"), max: 120 },
              { key: "phone", label: t("settings.field.phone"), max: 20, inputMode: "tel" },
              { key: "email", label: t("settings.field.email"), max: 254, inputMode: "email" },
              { key: "website", label: t("settings.field.website"), max: 200, inputMode: "url" },
              { key: "taxNumber", label: t("settings.field.taxNumber"), max: 40 },
              { key: "licenseNo", label: t("settings.field.licenseNo"), max: 60 },
              {
                key: "address",
                label: t("settings.field.address"),
                type: "textarea",
                max: 300,
                wide: true,
              },
            ],
          },
          {
            title: t("settings.business.selling"),
            fields: [
              {
                key: "defaultTaxId",
                label: t("settings.field.defaultTax"),
                type: "select",
                hint: t("settings.field.defaultTaxHint"),
                options: [
                  { value: "", label: t("charges.noTax") },
                  ...taxRates.map((x) => ({
                    value: x.id,
                    label: `${x.name} (${formatPercentBp(x.rateBp)}%)`,
                  })),
                ],
              },
              {
                key: "roundTo",
                label: t("settings.field.roundTo"),
                type: "select",
                hint: t("settings.field.roundToHint"),
                options: ROUND_TO.map((n) => ({
                  value: String(n),
                  label: t(`settings.roundTo.${n}`),
                })),
              },
              {
                key: "expiryAlertDays",
                label: t("settings.field.expiryAlertDays"),
                hint: t("settings.field.expiryAlertDaysHint"),
                required: true,
                max: 3,
                inputMode: "numeric",
              },
            ],
          },
        ]}
      />
    </div>
  );
}
