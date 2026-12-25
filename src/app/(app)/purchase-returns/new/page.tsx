import type { Metadata } from "next";
import { NewReturnPage } from "@/components/purchases/return-pages";

export const metadata: Metadata = { title: "Add purchase return" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await props.searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  return <NewReturnPage supplier={one(sp.supplier)} purchase={one(sp.purchase)} />;
}
