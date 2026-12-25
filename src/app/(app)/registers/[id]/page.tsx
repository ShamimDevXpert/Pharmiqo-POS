import type { Metadata } from "next";
import { ViewRegisterPage } from "@/components/registers/register-pages";

export const metadata: Metadata = { title: "Register details" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await props.params;
  const sp = await props.searchParams;
  return <ViewRegisterPage id={id} saved={typeof sp.saved === "string" ? sp.saved : undefined} />;
}
