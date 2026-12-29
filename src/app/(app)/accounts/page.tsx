import type { Metadata } from "next";
import { AccountsPage } from "@/components/accounts/account-pages";

export const metadata: Metadata = { title: "Accounts and dues" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <AccountsPage />;
}
