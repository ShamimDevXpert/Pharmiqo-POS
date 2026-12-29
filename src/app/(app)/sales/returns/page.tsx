import type { Metadata } from "next";
import { SaleReturnsListPage } from "@/components/returns/return-lists";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Sell returns" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <SaleReturnsListPage searchParams={props.searchParams} />;
}
