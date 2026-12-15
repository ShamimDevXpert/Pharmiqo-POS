import type { Metadata } from "next";
import { NewSaleReturnPage } from "@/components/sales/sale-return-pages";

export const metadata: Metadata = { title: "Sell return" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <NewSaleReturnPage saleId={id} />;
}
