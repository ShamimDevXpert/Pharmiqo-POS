import type { Metadata } from "next";
import { AdjustmentsPage } from "@/components/stock/adjustment-pages";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Stock adjustments" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <AdjustmentsPage searchParams={props.searchParams} />;
}
