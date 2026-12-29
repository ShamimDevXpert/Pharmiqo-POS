import type { Metadata } from "next";
import { ViewAdjustmentPage } from "@/components/stock/adjustment-pages";
import { flatten, type SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Stock adjustment" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await props.params;
  return <ViewAdjustmentPage id={id} saved={flatten(await props.searchParams).saved} />;
}
