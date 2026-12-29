import type { Metadata } from "next";
import { EditTransferPage } from "@/components/stock/transfer-pages";

export const metadata: Metadata = { title: "Edit stock transfer" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  return <EditTransferPage id={(await props.params).id} />;
}
