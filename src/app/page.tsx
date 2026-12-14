/* eslint-disable @next/next/no-img-element -- SVG logo, no optimisation needed */

/** Public entry page. Staff sign-in is added in slice M01.03; no inactive links are shown before then. */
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
      <p className="text-xs text-muted">Powered by Quantovest</p>
    </main>
  );
}
