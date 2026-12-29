import type { Metadata } from "next";
import { EditAdjustmentPage } from "@/components/stock/adjustment-pages";

export const metadata: Metadata = { title: "Edit stock adjustment" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  return <EditAdjustmentPage id={(await props.params).id} />;
}
