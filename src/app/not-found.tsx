import Link from "next/link";
import { t } from "@/lib/i18n";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-2xl font-semibold text-navy">{t("notFound.title")}</h1>
      <Link href="/dashboard" className="rounded-md bg-navy px-4 py-2 font-semibold text-white">
        {t("notFound.back")}
      </Link>
    </main>
  );
}
