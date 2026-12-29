import type { Metadata } from "next";
import { ViewTransferPage } from "@/components/stock/transfer-pages";
import { flatten, type SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Stock transfer" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await props.params;
  return <ViewTransferPage id={id} saved={flatten(await props.searchParams).saved} />;
}
