import type { Metadata } from "next";
import { DraftViewPage } from "@/components/sales/draft-pages";

export const metadata: Metadata = { title: "Saved cart" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <DraftViewPage id={id} />;
}
