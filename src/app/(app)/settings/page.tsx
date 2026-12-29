import {
  Barcode,
  Building2,
  ChevronRight,
  MapPin,
  Percent,
  Printer,
  ReceiptText,
  TextCursorInput,
  type LucideIcon,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Forbidden } from "@/components/forbidden";
import { t, type MessageKey } from "@/lib/i18n";
import { requireStaff } from "@/server/auth/page-guard";
import type { Permission } from "@/server/auth/permissions";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

type Card = {
  href: string;
  icon: LucideIcon;
  title: MessageKey;
  text: MessageKey;
  permission: Permission;
};
const CARDS: Card[] = [
  {
    href: "/settings/business",
    icon: Building2,
    title: "settings.business",
    text: "settings.business.card",
    permission: "settings.manage",
  },
  {
    href: "/settings/branches",
    icon: MapPin,
    title: "settings.branches",
    text: "settings.branches.card",
    permission: "branches.manage",
  },
  {
    href: "/settings/invoice-layouts",
    icon: ReceiptText,
    title: "settings.invoice",
    text: "settings.invoice.card",
    permission: "settings.manage",
  },
  {
    href: "/settings/barcode",
    icon: Barcode,
    title: "settings.barcode",
    text: "settings.barcode.card",
    permission: "settings.manage",
  },
  {
    href: "/settings/printers",
    icon: Printer,
    title: "settings.printers",
    text: "settings.printers.card",
    permission: "settings.manage",
  },
  {
    href: "/settings/tax-rates",
    icon: Percent,
    title: "settings.tax",
    text: "settings.tax.card",
    permission: "settings.manage",
  },
  {
    href: "/settings/field-labels",
    icon: TextCursorInput,
    title: "settings.fields",
    text: "settings.fields.card",
    permission: "settings.manage",
  },
];

export default async function SettingsPage() {
  const ctx = await requireStaff();
  const cards = CARDS.filter((c) => ctx.permissions.has(c.permission));
  if (!cards.length) return <Forbidden />;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5">
      <div>
        <h1 className="text-2xl font-semibold text-navy">{t("nav.settings")}</h1>
        <p className="mt-1 text-sm text-muted">{t("settings.intro")}</p>
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ href, icon: Icon, title, text }) => (
          <li key={href} className="min-w-0">
            <Link
              href={href}
              className="group flex h-full items-center gap-4 rounded-xl border border-line bg-white p-4 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/40 sm:p-5"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-navy">{t(title)}</span>
                <span className="mt-0.5 block text-sm text-muted">{t(text)}</span>
              </span>
              <ChevronRight
                aria-hidden
                className="size-5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-700"
              />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
