import type { Metadata } from "next";
import { ViewProductPage } from "@/components/products/product-pages";

export const metadata: Metadata = { title: "Product details" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  const saved = typeof sp.saved === "string" ? sp.saved : undefined;
  return <ViewProductPage id={id} saved={saved} />;
}
