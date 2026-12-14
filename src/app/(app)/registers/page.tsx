import type { Metadata } from "next";
import { RegistersListPage } from "@/components/registers/register-pages";

export const metadata: Metadata = { title: "Registers" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <RegistersListPage searchParams={await props.searchParams} />;
}
