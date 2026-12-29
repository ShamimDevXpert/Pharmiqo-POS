import type { Metadata } from "next";
import { AddTransferPage } from "@/components/stock/transfer-pages";

export const metadata: Metadata = { title: "Add stock transfer" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <AddTransferPage />;
}
