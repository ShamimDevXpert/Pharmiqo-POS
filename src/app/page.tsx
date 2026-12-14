/* eslint-disable @next/next/no-img-element -- SVG logo, no optimisation needed */
import Link from "next/link";

/** Public entry page with the staff sign-in entry point. */
export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 px-6 py-12 text-center">
      <img
        src="/brand/logo-on-light.svg"
        alt="Pharmiqo POS"
        width={360}
        height={68}
        className="h-auto w-72 sm:w-96"
      />
      <p className="font-heading text-lg text-navy-700 sm:text-xl">
        Smarter Pharmacy. Simpler Business.
      </p>
      <p className="max-w-md text-sm text-muted">
        Point of sale, batch and expiry tracking, and daily reporting for pharmacies in Bangladesh.
      </p>
      <Link
        href="/sign-in"
        className="rounded-md bg-navy px-6 py-3 font-semibold text-white hover:bg-navy-800"
      >
        Staff sign in
      </Link>
      <p className="text-xs text-muted">Powered by Quantovest</p>
    </main>
  );
}
