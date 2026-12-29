import type { Metadata } from "next";
import { OpeningBalancesPage } from "@/components/accounts/account-pages";
import type { SearchParams } from "@/components/ui/data-list";

export const metadata: Metadata = { title: "Opening balances" };
export const dynamic = "force-dynamic";

export default function Page(props: { searchParams: SearchParams }) {
  return <OpeningBalancesPage searchParams={props.searchParams} />;
}
