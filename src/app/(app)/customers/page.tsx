import type { Metadata } from "next";
import { ContactsList } from "@/components/contacts/contacts-list";

export const metadata: Metadata = { title: "Customers" };
export const dynamic = "force-dynamic";

export default function CustomersPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ContactsList side="customer" searchParams={props.searchParams} />;
}
