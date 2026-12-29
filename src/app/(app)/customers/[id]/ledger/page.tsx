import type { Metadata } from "next";
import { LedgerPage } from "@/components/accounts/account-pages";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Customer ledger" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const { id } = await props.params;
  return <LedgerPage side="customer" id={id} searchParams={props.searchParams} />;
}
