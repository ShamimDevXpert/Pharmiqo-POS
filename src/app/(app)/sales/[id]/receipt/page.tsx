import type { Metadata } from "next";
import { SaleReceiptPage } from "@/components/sales/sale-pages";

export const metadata: Metadata = { title: "Receipt" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([props.params, props.searchParams]);
  return (
    <SaleReceiptPage
      id={id}
      paper={sp.paper === "a4" || sp.paper === "80mm" ? sp.paper : null}
      autoprint={sp.autoprint === "1"}
    />
  );
}
