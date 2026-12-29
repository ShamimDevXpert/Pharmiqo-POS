import type { Metadata } from "next";
import { TransfersPage } from "@/components/stock/transfer-pages";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Stock transfers" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <TransfersPage searchParams={props.searchParams} />;
}
