/* eslint-disable @next/next/no-img-element -- SVG logos, no optimisation needed */
import {
  ArrowRight,
  Banknote,
  Barcode,
  CalendarClock,
  HandCoins,
  PackageCheck,
  ReceiptText,
  ScanBarcode,
  ShieldCheck,
  ShoppingBasket,
  Wallet,
} from "lucide-react";
import Link from "next/link";

const FEATURES = [
  {
    icon: ScanBarcode,
    title: "Counter sales",
    body: "Scan a barcode or search by name. Give a discount on a line or on the whole invoice, split the bill across payment methods, and let the screen work out the change. Drafts, quotations and suspended sales wait on the same screen.",
  },
  {
    icon: CalendarClock,
    title: "Batches and expiry",
    body: "Every received line becomes its own batch with a lot number and expiry date. The counter sells the earliest expiry first and never sells an expired batch.",
  },
  {
    icon: ShoppingBasket,
    title: "Purchases and suppliers",
    body: "Order, receive, pay in parts, return goods. What you owe each supplier is calculated from the invoices and payments you record.",
  },
  {
    icon: HandCoins,
    title: "Customer dues",
    body: "Sell on credit, take part payments, keep an advance balance. A payment from a customer clears their oldest unpaid invoices first.",
  },
  {
    icon: Banknote,
    title: "Cash registers",
    body: "Each cashier opens a register with counted cash and closes it against the amount the system expects.",
  },
  {
    icon: Barcode,
    title: "Barcode labels",
    body: "Print shelf and pack labels whose price, lot and expiry come from the recorded batch.",
  },
  {
    icon: ShieldCheck,
    title: "Staff, roles and branches",
    body: "Roles decide who may sell, change a price, give a discount or see purchase costs. Staff work only in the branches they are given.",
  },
  {
    icon: ReceiptText,
    title: "Receipts",
    body: "80 mm thermal or A4, with the total in words and your shop's header.",
  },
];

const STEPS = [
  {
    icon: PackageCheck,
    title: "Receive stock",
    body: "Enter the supplier's invoice. Each line is booked with its lot and expiry.",
  },
  {
    icon: ScanBarcode,
    title: "Sell",
    body: "The cashier scans, takes payment and prints the receipt.",
  },
  {
    icon: Wallet,
    title: "Collect dues",
    body: "Record what credit customers pay back, at the counter or later.",
  },
  {
    icon: Banknote,
    title: "Close the day",
    body: "Count the drawer and close the register against the expected cash.",
  },
];

/** Public landing page: what Pharmiqo POS does, and the staff sign-in entry point. */
export default function Home() {
  return (
    <div className="bg-white text-ink">
      <header className="sticky top-0 z-40 border-b border-line/70 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href="/" className="shrink-0">
            <img
              src="/brand/logo-on-light.svg"
              alt="Pharmiqo POS"
              width={170}
              height={32}
              className="h-7 w-auto sm:h-8"
            />
          </Link>
          <nav aria-label="Page sections" className="ml-6 hidden gap-6 text-sm font-medium md:flex">
            <a href="#features" className="text-muted hover:text-navy">
              Features
            </a>
            <a href="#workflow" className="text-muted hover:text-navy">
              How a day runs
            </a>
            <a href="#bangladesh" className="text-muted hover:text-navy">
              Made for Bangladesh
            </a>
          </nav>
          <Link
            href="/sign-in"
            className="ml-auto rounded-xl bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy-800"
          >
            Sign in
          </Link>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative isolate overflow-hidden">
          <div aria-hidden className="landing-mesh absolute inset-0 -z-10" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pt-14 pb-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-20 lg:pb-24">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white/70 px-3 py-1 text-xs font-semibold text-blue-800">
                <span aria-hidden className="bg-aurora size-2 rounded-full" />
                Pharmacy point of sale for Bangladesh
              </p>
              <h1 className="mt-5 text-4xl leading-[1.1] font-bold tracking-tight text-navy sm:text-5xl lg:text-6xl">
                Smarter Pharmacy. Simpler Business.
              </h1>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">
                Pharmiqo POS runs the counter and the stock room of a pharmacy. It keeps every batch
                with its lot and expiry date, and it shows what customers owe you and what you owe
                your suppliers.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  href="/sign-in"
                  className="inline-flex h-12 items-center gap-2 rounded-xl bg-navy px-6 font-semibold text-white shadow-lg shadow-blue-900/20 hover:bg-navy-800"
                >
                  Staff sign in
                  <ArrowRight aria-hidden className="size-4" />
                </Link>
                <a
                  href="#features"
                  className="inline-flex h-12 items-center rounded-xl border border-line bg-white px-6 font-semibold text-navy hover:border-blue-300"
                >
                  See the features
                </a>
              </div>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted">
                <li>Cash, card, bKash, Nagad, bank and cheque</li>
                <li>80 mm and A4 receipts</li>
                <li>Several branches under one account</li>
              </ul>
            </div>
            <PosPreview />
          </div>
        </section>

        {/* Features */}
        <section id="features" aria-labelledby="features-heading" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2
              id="features-heading"
              className="max-w-2xl text-3xl font-bold tracking-tight text-navy sm:text-4xl"
            >
              From the supplier&apos;s invoice to the customer&apos;s receipt
            </h2>
            <p className="mt-4 max-w-2xl text-muted">
              Selling, buying and stock share one record: a sale takes the units off the shelf
              count, and a supplier payment lowers what you owe that supplier.
            </p>
            <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <li
                  key={title}
                  className="card group rounded-2xl p-6 transition hover:-translate-y-0.5"
                >
                  <span className="grid size-11 place-items-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-blue-200/70 transition group-hover:bg-navy group-hover:text-white group-hover:ring-navy">
                    <Icon aria-hidden className="size-5" />
                  </span>
                  <h3 className="mt-5 text-base font-semibold text-navy">{title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Workflow */}
        <section
          id="workflow"
          aria-labelledby="workflow-heading"
          className="scroll-mt-20 bg-workspace py-20"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2
              id="workflow-heading"
              className="text-3xl font-bold tracking-tight text-navy sm:text-4xl"
            >
              How a day runs
            </h2>
            <ol className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map(({ icon: Icon, title, body }, i) => (
                <li key={title} className="card relative rounded-2xl p-6">
                  <span className="font-heading text-sm font-semibold text-blue-700 tabular-nums">
                    Step {i + 1}
                  </span>
                  <div className="mt-3 flex items-center gap-3">
                    <Icon aria-hidden className="size-5 text-navy" />
                    <h3 className="text-base font-semibold text-navy">{title}</h3>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Bangladesh */}
        <section
          id="bangladesh"
          aria-labelledby="bd-heading"
          className="relative isolate scroll-mt-20 overflow-hidden bg-navy py-20 text-white"
        >
          <div aria-hidden className="hero-glow absolute inset-0 -z-10" />
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 id="bd-heading" className="text-3xl font-bold tracking-tight sm:text-4xl">
              Made for pharmacies in Bangladesh
            </h2>
            <dl className="mt-12 grid gap-5 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-6">
                <dt className="text-sm font-medium text-slate-300">Money in taka</dt>
                <dd className="mt-2">
                  <span className="font-heading block text-3xl font-semibold tabular-nums">
                    ৳12,34,567.00
                  </span>
                  <span className="mt-2 block text-sm text-slate-300">
                    Lakh grouping on screen, and receipts spell the total out: &ldquo;Two Hundred
                    Twenty-Five Taka Only&rdquo;.
                  </span>
                </dd>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-6">
                <dt className="text-sm font-medium text-slate-300">Bangla names</dt>
                <dd className="mt-2">
                  <span lang="bn" className="font-heading block text-3xl font-semibold">
                    প্রধান শাখা
                  </span>
                  <span className="mt-2 block text-sm text-slate-300">
                    Your pharmacy and its branches can carry a Bangla name next to the English one.
                  </span>
                </dd>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-6">
                <dt className="text-sm font-medium text-slate-300">Mobile money</dt>
                <dd className="mt-2">
                  <span className="font-heading block text-3xl font-semibold">bKash · Nagad</span>
                  <span className="mt-2 block text-sm text-slate-300">
                    Recorded as their own payment methods, so the register shows each one apart.
                  </span>
                </dd>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-6">
                <dt className="text-sm font-medium text-slate-300">Dhaka business day</dt>
                <dd className="mt-2">
                  <span className="font-heading block text-3xl font-semibold tabular-nums">
                    DD-MM-YYYY
                  </span>
                  <span className="mt-2 block text-sm text-slate-300">
                    Dates follow Asia/Dhaka time, and a batch counts as expired from the morning of
                    its expiry date.
                  </span>
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* Closing call to action */}
        <section aria-labelledby="cta-heading" className="py-20">
          <div className="mx-auto flex max-w-4xl flex-col items-center px-4 text-center sm:px-6">
            <img src="/brand/symbol.svg" alt="" width={56} height={56} className="size-14" />
            <h2
              id="cta-heading"
              className="mt-6 text-3xl font-bold tracking-tight text-navy sm:text-4xl"
            >
              Staff sign-in
            </h2>
            <p className="mt-4 max-w-xl text-muted">
              Sign in with the username or e-mail your pharmacy&apos;s owner gave you.
            </p>
            <Link
              href="/sign-in"
              className="mt-8 inline-flex h-12 items-center gap-2 rounded-xl bg-navy px-6 font-semibold text-white hover:bg-navy-800"
            >
              Sign in to Pharmiqo
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-8 text-sm text-muted sm:flex-row sm:px-6">
          <span>© 2026 Pharmiqo POS</span>
          <span>Powered by Quantovest</span>
        </div>
      </footer>
    </div>
  );
}

/** Decorative sample of the POS cart. Made-up lines, labelled as a sample; hidden from screen readers. */
function PosPreview() {
  const lines = [
    { name: "Paracetamol 500 mg", qty: "2 strips", amount: "৳24.00" },
    { name: "Omeprazole 20 mg", qty: "1 strip", amount: "৳70.00" },
    { name: "Oral saline sachet", qty: "5 pcs", amount: "৳30.00" },
  ];
  return (
    <div aria-hidden className="relative mx-auto w-full max-w-md select-none lg:max-w-none">
      <div className="bg-aurora absolute -inset-4 -z-10 rounded-[2rem] opacity-25 blur-2xl" />
      <div className="card rounded-3xl p-5 sm:p-6">
        <div className="flex items-center justify-between">
          <span className="font-heading text-sm font-semibold text-navy">New sale</span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-muted">
            Sample screen
          </span>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-workspace px-3 py-2.5 text-sm text-muted">
          <ScanBarcode className="size-4 text-blue-700" />
          Scan or type a product
        </div>
        <ul className="mt-4 divide-y divide-line/70 text-sm">
          {lines.map((l) => (
            <li key={l.name} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink">{l.name}</span>
                <span className="block text-xs text-muted">{l.qty}</span>
              </span>
              <span className="tabular-nums">{l.amount}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 space-y-1 border-t border-line pt-3 text-sm tabular-nums">
          <div className="flex justify-between text-muted">
            <span>Subtotal</span>
            <span>৳124.00</span>
          </div>
          <div className="flex justify-between text-muted">
            <span>Discount 5%</span>
            <span>-৳6.20</span>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between rounded-xl bg-navy px-4 py-3 text-white">
          <span className="text-sm">Total payable</span>
          <span className="font-heading text-xl font-semibold tabular-nums">৳117.80</span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs font-semibold">
          <span className="rounded-lg border border-line py-2 text-navy">Cash</span>
          <span className="rounded-lg border border-blue-300 bg-blue-50 py-2 text-blue-800">
            bKash
          </span>
          <span className="rounded-lg border border-line py-2 text-navy">Card</span>
        </div>
      </div>
      <div className="card absolute right-6 -bottom-11 hidden items-center gap-3 rounded-2xl px-4 py-3 sm:flex">
        <span className="grid size-9 place-items-center rounded-xl bg-amber-50 text-amber-700">
          <CalendarClock className="size-5" />
        </span>
        <span className="text-xs">
          <span className="block font-semibold text-ink">Lot B-2417</span>
          <span className="block text-muted">Expires in 14 days</span>
        </span>
      </div>
    </div>
  );
}
