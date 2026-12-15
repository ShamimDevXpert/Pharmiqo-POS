import type { Metadata } from "next";
import { ViewSaleReturnPage } from "@/components/sales/sale-return-pages";

export const metadata: Metadata = { title: "Sale return" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([props.params, props.searchParams]);
  return <ViewSaleReturnPage id={id} saved={typeof sp.saved === "string" ? sp.saved : undefined} />;
}
