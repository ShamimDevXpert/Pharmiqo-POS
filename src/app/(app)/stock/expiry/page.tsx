import type { Metadata } from "next";
import { StockExpiryPage } from "@/components/stock/stock-pages";

export const metadata: Metadata = { title: "Stock expiry" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <StockExpiryPage searchParams={await props.searchParams} />;
}
