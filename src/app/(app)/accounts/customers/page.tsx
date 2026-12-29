import type { Metadata } from "next";
import { BalancesPage } from "@/components/accounts/account-pages";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Customer dues" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <BalancesPage side="customer" searchParams={props.searchParams} />;
}
