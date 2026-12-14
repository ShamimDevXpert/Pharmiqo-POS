import type { Metadata } from "next";
import { ViewSalePage } from "@/components/sales/sale-pages";

export const metadata: Metadata = { title: "Sale" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <ViewSalePage id={id} />;
}
