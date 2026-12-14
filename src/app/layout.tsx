import type { Metadata, Viewport } from "next";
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

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
