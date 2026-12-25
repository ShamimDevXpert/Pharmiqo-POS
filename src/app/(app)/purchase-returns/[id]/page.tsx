import type { Metadata } from "next";
import { ViewReturnPage } from "@/components/purchases/return-pages";

export const metadata: Metadata = { title: "Purchase return details" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  return <ViewReturnPage id={id} saved={typeof sp.saved === "string" ? sp.saved : undefined} />;
}
