import type { Metadata } from "next";
import { ViewPurchasePage } from "@/components/purchases/purchase-pages";

export const metadata: Metadata = { title: "Purchase details" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const saved = typeof sp.saved === "string" ? sp.saved : undefined;
  return <ViewPurchasePage id={id} saved={saved} />;
}
