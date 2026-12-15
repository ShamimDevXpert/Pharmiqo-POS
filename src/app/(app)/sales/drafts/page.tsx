import type { Metadata } from "next";
import { DraftListPage } from "@/components/sales/draft-list";

export const metadata: Metadata = { title: "Drafts" };
export const dynamic = "force-dynamic";

export default function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <DraftListPage kind="draft" searchParams={props.searchParams} />;
}
