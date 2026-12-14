import type { Metadata } from "next";
import { StockReportPage } from "@/components/stock/stock-pages";

export const metadata: Metadata = { title: "Stock report" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <StockReportPage searchParams={await props.searchParams} />;
}
