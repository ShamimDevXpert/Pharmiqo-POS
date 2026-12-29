import type { Metadata } from "next";
import { QuarantinePage } from "@/components/returns/return-lists";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Held medicines" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <QuarantinePage searchParams={props.searchParams} />;
}
