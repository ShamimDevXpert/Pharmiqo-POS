import type { Metadata } from "next";
import { NewContactPage } from "@/components/contacts/contact-pages";

export const metadata: Metadata = { title: "Add contact" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <NewContactPage side="customer" />;
}
