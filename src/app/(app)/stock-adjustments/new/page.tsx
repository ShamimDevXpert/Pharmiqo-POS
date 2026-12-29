import type { Metadata } from "next";
import { AddAdjustmentPage } from "@/components/stock/adjustment-pages";

export const metadata: Metadata = { title: "Add stock adjustment" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <AddAdjustmentPage />;
}
