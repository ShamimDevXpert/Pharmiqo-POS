import type { Metadata } from "next";
import { NewPurchasePage } from "@/components/purchases/purchase-pages";

export const metadata: Metadata = { title: "Add purchase" };
export const dynamic = "force-dynamic";

export default function Page() {
  return <NewPurchasePage />;
}
