import type { Metadata } from "next";
import { EditContactPage } from "@/components/contacts/contact-pages";

export const metadata: Metadata = { title: "Edit contact" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <EditContactPage side="supplier" id={id} />;
}
