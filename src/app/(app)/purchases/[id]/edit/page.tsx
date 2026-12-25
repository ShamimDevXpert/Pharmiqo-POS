import type { Metadata } from "next";
import { EditPurchasePage } from "@/components/purchases/purchase-pages";

export const metadata: Metadata = { title: "Edit purchase" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <EditPurchasePage id={id} />;
}
