import type { Metadata } from "next";
import { ViewContactPage } from "@/components/contacts/contact-pages";

export const metadata: Metadata = { title: "Contact details" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const saved = typeof sp.saved === "string" ? sp.saved : undefined;
  return <ViewContactPage side="customer" id={id} saved={saved} />;
}
