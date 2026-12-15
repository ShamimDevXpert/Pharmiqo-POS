import type { Metadata } from "next";
import { QuotationPrintPage } from "@/components/sales/draft-pages";

export const metadata: Metadata = { title: "Quotation" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([props.params, props.searchParams]);
  return (
    <QuotationPrintPage
      id={id}
      paper={sp.paper === "a4" ? "a4" : "80mm"}
      autoprint={sp.autoprint === "1"}
    />
  );
}
