import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { LOCALE_COOKIE, toLocale } from "@/lib/i18n/locale";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Pharmiqo POS", template: "%s · Pharmiqo POS" },
  description: "Smarter Pharmacy. Simpler Business.",
  applicationName: "Pharmiqo POS",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#031336",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // `t()` in the browser reads the language from here (D107).
  const locale = toLocale((await cookies()).get(LOCALE_COOKIE)?.value);
  return (
    <html lang={locale}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
