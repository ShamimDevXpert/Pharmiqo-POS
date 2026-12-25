import type { Metadata } from "next";
import { NewProductPage } from "@/components/products/product-pages";

export const metadata: Metadata = { title: "Add product" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <NewProductPage />;
}
