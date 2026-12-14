import type { Metadata } from "next";
import { requireSession } from "@/server/auth/session";
import { SignOutButton } from "@/components/sign-out-button";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

// Interim signed-in landing page for M01.03; the app shell and KPI dashboard replace it in M01.05.
export default async function DashboardPage() {
  const { user } = await requireSession();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold text-navy">Welcome, {user.name}</h1>
      <SignOutButton className="w-fit rounded-md border border-line bg-white px-4 py-2 text-sm font-medium" />
    </main>
  );
}
