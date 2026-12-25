/* eslint-disable @next/next/no-img-element -- static SVG logo */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/server/auth/session";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage() {
  if (await getSession()) redirect("/dashboard");
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <img
            src="/brand/logo-on-light.svg"
            alt="Pharmiqo POS"
            width={280}
            height={53}
            className="h-auto w-64"
          />
          <p className="font-heading text-base text-navy-700">
            Smarter Pharmacy. Simpler Business.
          </p>
        </div>
        <div className="rounded-xl border border-line bg-white p-6 shadow-sm">
          <h1 className="mb-1 text-xl font-semibold text-navy">Staff sign in</h1>
          <p className="mb-6 text-sm text-muted">
            Use the username or e-mail your manager gave you.
          </p>
          <SignInForm />
        </div>
        <p className="mt-6 text-center text-xs text-muted">Powered by Quantovest</p>
      </div>
    </main>
  );
}
