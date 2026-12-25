import type { Metadata } from "next";
import { EditProductPage } from "@/components/products/product-pages";

export const metadata: Metadata = { title: "Edit product" };
export const dynamic = "force-dynamic";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  return <EditProductPage id={id} />;
}
