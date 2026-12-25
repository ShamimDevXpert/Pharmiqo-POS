import { ShieldAlert } from "lucide-react";
import { t } from "@/lib/i18n";

export function Forbidden() {
  return (
    <section className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-white p-8 text-center">
      <ShieldAlert aria-hidden className="mx-auto mb-3 size-10 text-warning" />
      <h1 className="text-lg font-semibold text-navy">{t("forbidden.title")}</h1>
      <p className="mt-2 text-sm text-muted">{t("forbidden.body")}</p>
    </section>
  );
}
