import type { Metadata } from "next";
import { CurrentRegisterPage } from "@/components/registers/register-pages";

export const metadata: Metadata = { title: "Cash register" };
export const dynamic = "force-dynamic";

export default async function Page(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await props.searchParams;
  return <CurrentRegisterPage saved={typeof sp.saved === "string" ? sp.saved : undefined} />;
}
