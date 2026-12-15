import type { Metadata } from "next";
import { ContactsList } from "@/components/contacts/contacts-list";

export const metadata: Metadata = { title: "Suppliers" };
export const dynamic = "force-dynamic";

export default function SuppliersPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ContactsList side="supplier" searchParams={props.searchParams} />;
}
