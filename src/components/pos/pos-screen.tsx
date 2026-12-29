"use client";

import {
  ClipboardList,
  FilePen,
  FileText,
  History,
  Minus,
  PauseCircle,
  Plus,
  Printer,
  ScanBarcode,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PaymentDialog } from "@/components/pos/pos-payment";
import { LotDialog } from "@/components/pos/pos-lot";
import { chargeRows } from "@/components/sales/charge-rows";
import { RecentDialog, SuspendedDialog } from "@/components/pos/pos-saved";
import { formatDisplayDate } from "@/lib/dates";
import { t } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import {
  addProduct,
  cartFigures,
  cartTax,
  cartFromDraft,
  draftBody,
  emptyCart,
  packQuantity,
  presetPayments,
  refreshProducts,
  removeLine,
  saleBody,
  stepQuantity,
  stockShortfalls,
  updateLine,
  type Cart,
  type CartCharges,
  type CartCustomer,
  type CartLine,
  type CartProduct,
  type DiscountType,
  type DraftCartData,
  type DraftKind,
  type PayMode,
  type PaymentRow,
} from "@/lib/pos-cart";
import { MAX_SALE_LINES } from "@/lib/sales";

type Product = CartProduct & { genericName: string | null; unitShortName: string; exact: boolean };
type Option = { id: string; name: string };
export type PosProps = {
  register: { id: string; branchName: string };
  /** The working branch of the header when it is not the register's location. */
  otherBranch: string | null;
  walkIn: CartCustomer;
  agents: (Option & { commissionBp: number })[];
  categories: Option[];
  brands: Option[];
  products: Product[];
  canPrice: boolean;
  /** D100: the business's taxes, default tax and rounding. */
  charges: CartCharges;
  /** Goods expiring within this many days are marked (Settings). */
  expiryAlertDays: number;
  /** The default printer of the register's location. */
  printer: { paper: "80mm" | "a4"; autoPrint: boolean } | null;
  canDiscount: boolean;
  /** D91: may choose the lot of a line, with a reason. */
  canChooseLot: boolean;
  today: string;
  /** D80: a saved cart to open on arrival (from the Drafts or Quotations list). */
  openDraftId?: string | null;
  /** D82: the caller's suspended sales here when the page was loaded. */
  suspendedCount: number;
};
type SaleResult = {
  id: string;
  invoiceNo: string;
  total: number;
  paid: number;
  due: number;
  change: number;
};
/** A posting whose answer is not known yet: the same key and body are sent again (D68). */
type Pending = { key: string; body: ReturnType<typeof saleBody> };
type Stored = { cart: Cart; pending: Pending | null };
type Problem = {
  error?: {
    code?: string;
    message?: string;
    details?: { path: string; message: string }[] | Record<string, unknown>;
  };
};
type Phase =
  | { kind: "idle" }
  | { kind: "posting" }
  | { kind: "unknown" }
  | { kind: "done"; result: SaleResult };

const input =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const small =
  "h-9 w-full rounded-md border border-line bg-white px-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const label = "mb-1 block text-sm font-semibold";
const card = "rounded-xl border border-line bg-white p-3 shadow-sm sm:p-4";
const POST_TIMEOUT_MS = 20_000;

const newKey = () => crypto.randomUUID();
const storageKey = (registerId: string) => `pharmiqo.pos.${registerId}`;
const lastKey = (registerId: string) => `pharmiqo.pos.${registerId}.last`;
type LastSale = { id: string; invoiceNo: string };

function readLast(registerId: string): LastSale | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(lastKey(registerId)) ?? "null") as LastSale;
    return v && typeof v.id === "string" && typeof v.invoiceNo === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * D75: prints the stored receipt from a hidden frame, so the POS stays where it is. The frame's
 * page opens the print dialog itself once it has loaded; the frame goes with the next print.
 */
function printReceipt(id: string, paper: "80mm" | "a4") {
  printPage(`/sales/${id}/receipt?paper=${paper}&autoprint=1`);
}

/** D83: a quotation prints the same way, from its own page. */
function printQuotation(id: string, paper: "80mm" | "a4") {
  printPage(`/sales/drafts/${id}/print?paper=${paper}&autoprint=1`);
}

function printPage(src: string) {
  document.getElementById("pos-print-frame")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "pos-print-frame";
  frame.title = "Receipt";
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText =
    "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.src = src;
  document.body.appendChild(frame);
}

function readStored(registerId: string): Stored | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(registerId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Stored;
    return v && v.cart && Array.isArray(v.cart.lines) ? v : null;
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

/** The counter (S15, S16). Rendered in the browser only: the cart lives in the tab (D66). */
export function PosScreen(props: PosProps) {
  const mounted = useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
  if (!mounted) return <p className="text-sm text-muted">{t("pos.loading")}</p>;
  return <Counter {...props} />;
}

function daysUntil(date: string, today: string) {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

function Counter(props: PosProps) {
  const uid = useId();
  const [stored] = useState(() => readStored(props.register.id));
  const [last, setLast] = useState<LastSale | null>(() => readLast(props.register.id));
  const [printing, setPrinting] = useState<string | null>(null);
  const [cart, setCart] = useState<Cart>(() => stored?.cart ?? emptyCart(props.walkIn));
  const [pending, setPending] = useState<Pending | null>(() => stored?.pending ?? null);
  const [phase, setPhase] = useState<Phase>(() =>
    stored?.pending ? { kind: "unknown" } : { kind: "idle" },
  );
  const [products, setProducts] = useState<Product[]>(props.products);
  const [category, setCategory] = useState("");
  const [brand, setBrand] = useState("");
  const [text, setText] = useState("");
  const [hits, setHits] = useState<Product[] | null>(null);
  const [active, setActive] = useState(0);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  /** D91: the cart line whose lot is being chosen. */
  const [lotFor, setLotFor] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [payment, setPayment] = useState<{
    rows: PaymentRow[];
    note: string;
    staffNote: string;
  } | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [customerText, setCustomerText] = useState("");
  const [customers, setCustomers] = useState<CartCustomer[] | null>(null);
  /** D79: a save of the cart as draft, quotation or suspended sale is under way. */
  const [saving, setSaving] = useState(false);
  const [suspendNote, setSuspendNote] = useState<string | null>(null);
  const [savedQuote, setSavedQuote] = useState<{ id: string; refNo: string } | null>(null);
  const [recentOpen, setRecentOpen] = useState(false);
  const [suspendedOpen, setSuspendedOpen] = useState(false);
  const [suspendedCount, setSuspendedCount] = useState(props.suspendedCount);

  const searchRef = useRef<HTMLInputElement>(null);
  const suspendRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLDialogElement>(null);
  const statusRef = useRef<HTMLDialogElement>(null);
  const customerRef = useRef<HTMLInputElement>(null);
  const newSaleRef = useRef<HTMLButtonElement>(null);
  const printRef = useRef<HTMLButtonElement>(null);
  /** Scans are handled one after another, in the order they were made. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const cartRef = useRef(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const figures = useMemo(() => cartFigures(cart, props.charges), [cart, props.charges]);
  const shortfalls = useMemo(() => stockShortfalls(cart), [cart]);
  const tax = cartTax(cart, props.charges);
  const paper = props.printer?.paper ?? "80mm";
  const autoPrint = props.printer?.autoPrint ?? false;
  const locked = phase.kind === "posting" || phase.kind === "unknown";
  const total = figures.totals?.total ?? null;
  const hasCart = cart.lines.length > 0;

  // The cart and an unconfirmed posting survive a reload of the tab.
  useEffect(() => {
    try {
      if (!hasCart && !pending) window.sessionStorage.removeItem(storageKey(props.register.id));
      else {
        window.sessionStorage.setItem(
          storageKey(props.register.id),
          JSON.stringify({ cart, pending } satisfies Stored),
        );
      }
    } catch {
      // A full or blocked storage only costs the reload safety.
    }
  }, [cart, pending, hasCart, props.register.id]);

  // V01 5:01: leaving with a cart asks first.
  useEffect(() => {
    if (!hasCart && !pending) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [hasCart, pending]);

  const focusSearch = useCallback(() => searchRef.current?.focus(), []);
  useEffect(() => {
    if (phase.kind === "idle") focusSearch();
  }, [phase.kind, focusSearch]);

  const change = useCallback((next: Cart) => {
    setCart(next);
    setServerErrors({});
    setRefusal(null);
  }, []);

  const fetchProducts = useCallback(
    async (q: string, signal?: AbortSignal): Promise<Product[]> => {
      const params = new URLSearchParams({ q, category, brand, limit: q ? "12" : "24" });
      const res = await fetch(`/api/v1/pos/products?${params}`, { signal });
      if (!res.ok) throw new Error(String(res.status));
      return ((await res.json()) as { items: Product[] }).items;
    },
    [category, brand],
  );

  const reloadPanel = useCallback(
    async (signal?: AbortSignal) => {
      try {
        setProducts(await fetchProducts("", signal));
      } catch {
        // The panel keeps what it showed; the search reports its own failures.
      }
    },
    [fetchProducts],
  );
  /** The products of the cart as the server has them now; what cannot be read is left out. */
  const currentProducts = useCallback(async (of: Cart): Promise<Product[]> => {
    const wanted = new Map(of.lines.map((l) => [l.product.id, l.product.sku]));
    const found = await Promise.all(
      [...wanted].map(async ([id, sku]) => {
        try {
          const params = new URLSearchParams({ q: sku, limit: "12" });
          const res = await fetch(`/api/v1/pos/products?${params}`);
          if (!res.ok) return null;
          const { items } = (await res.json()) as { items: Product[] };
          return items.find((p) => p.id === id) ?? null;
        } catch {
          return null;
        }
      }),
    );
    return found.filter((p): p is Product => p !== null);
  }, []);
  const firstPanel = useRef(true);
  useEffect(() => {
    if (firstPanel.current) {
      firstPanel.current = false;
      return;
    }
    const c = new AbortController();
    void reloadPanel(c.signal);
    return () => c.abort();
  }, [reloadPanel]);

  // Suggestions while typing.
  useEffect(() => {
    const q = text.trim();
    if (!q) return;
    const c = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const items = await fetchProducts(q, c.signal);
        setHits(items);
        setActive(0);
      } catch {
        // Typing on aborts the request; a real failure is reported on Enter.
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      c.abort();
    };
  }, [text, fetchProducts]);

  const pick = useCallback(
    (p: Product) => {
      if (p.sellable < 1) {
        setMessage({
          tone: "error",
          text:
            p.expired > 0
              ? t("pos.noStockExpired", { name: p.name, expired: String(p.expired) })
              : t("pos.noStock", { name: p.name }),
        });
        return;
      }
      const out = addProduct(cartRef.current, p, newKey);
      if (!out.added) {
        setMessage({ tone: "error", text: t("pos.cartFull", { max: String(MAX_SALE_LINES) }) });
        return;
      }
      cartRef.current = out.cart;
      change(out.cart);
      const line = out.cart.lines.find((l) => l.key === out.key)!;
      setMessage({ tone: "info", text: t("pos.added", { name: p.name, quantity: line.quantity }) });
    },
    [change],
  );

  /** Enter in the search field: a scanned code is added; anything else asks for a choice. */
  function submitSearch() {
    const q = text.trim();
    if (!q) return;
    if (hits && hits.length > 1 && active > 0 && hits[active]) {
      choose(hits[active]);
      return;
    }
    setText("");
    setHits(null);
    queue.current = queue.current.then(async () => {
      try {
        const items = await fetchProducts(q);
        const exact = items.filter((p) => p.exact);
        const only = exact.length === 1 ? exact[0] : items.length === 1 ? items[0] : null;
        if (only) pick(only);
        else if (!items.length) {
          setMessage({ tone: "error", text: t("pos.search.noMatch", { text: q }) });
        } else {
          setText(q);
          setHits(items);
          setActive(0);
          setMessage({
            tone: "info",
            text: t("pos.search.choose", { count: String(items.length), text: q }),
          });
        }
      } catch {
        setMessage({ tone: "error", text: t("pos.search.failed") });
      }
    });
  }
  function choose(p: Product) {
    setText("");
    setHits(null);
    pick(p);
    focusSearch();
  }

  // Customer search.
  useEffect(() => {
    if (!customerOpen) return;
    const c = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: customerText.trim(), limit: "8" });
        const res = await fetch(`/api/v1/pos/customers?${params}`, { signal: c.signal });
        if (res.ok) setCustomers(((await res.json()) as { items: CartCustomer[] }).items);
      } catch {
        // Aborted by the next key.
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      c.abort();
    };
  }, [customerOpen, customerText]);
  function setCustomer(c: CartCustomer) {
    // A group discount belongs to its customer: it goes when the customer changes.
    const groupApplied =
      cart.discountType === "percent" &&
      cart.customer.groupDiscountBp > 0 &&
      cart.discountValue === formatPercentBp(cart.customer.groupDiscountBp) &&
      !props.canDiscount;
    change({
      ...cart,
      customer: c,
      ...(groupApplied ? { discountType: "none" as const, discountValue: "" } : {}),
    });
    setCustomerOpen(false);
    setCustomerText("");
    setCustomers(null);
    focusSearch();
  }

  function openPayment(mode: PayMode) {
    if (locked || saving || !hasCart) return;
    if (total === null) {
      setRefusal(t("pos.fix"));
      return;
    }
    setPaymentError(null);
    setPayment({
      rows: presetPayments(mode, total, newKey),
      note: cart.note ?? "",
      staffNote: cart.staffNote ?? "",
    });
  }

  const countSuspended = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/pos/suspended");
      if (res.ok) setSuspendedCount(((await res.json()) as { items: unknown[] }).items.length);
    } catch {
      // The count is a guide; the list itself reports its failures.
    }
  }, []);
  // Arriving with ?open=<id>: open that saved cart once, then drop it from the address.
  const openedOnArrival = useRef(false);
  useEffect(() => {
    if (openedOnArrival.current || !props.openDraftId) return;
    openedOnArrival.current = true;
    window.history.replaceState(null, "", "/pos");
    void openDraft(props.openDraftId);
    // openDraft is recreated each render; running once on arrival is the intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.openDraftId]);

  /** D79: keep the cart as a draft, a quotation or a suspended sale, and start a new one. */
  async function saveCart(kind: DraftKind, note?: string) {
    if (locked || saving || !hasCart) return;
    if (total === null) {
      setRefusal(t("pos.fix"));
      return;
    }
    const of = note === undefined ? cart : { ...cart, note };
    const opened = cart.draft ?? null;
    setSaving(true);
    setRefusal(null);
    try {
      const res = await fetch(opened ? `/api/v1/sale-drafts/${opened.id}` : "/api/v1/sale-drafts", {
        method: opened ? "PUT" : "POST",
        headers: { "content-type": "application/json", "idempotency-key": newKey() },
        body: JSON.stringify(draftBody(of, kind)),
      });
      if (!res.ok) {
        const problem = ((await res.json().catch(() => null)) as Problem | null)?.error;
        const first = Array.isArray(problem?.details) ? problem.details[0]?.message : undefined;
        setRefusal(
          `${t("pos.saveCart.refused")} ${first ?? problem?.message ?? t("users.genericError")}`,
        );
        return;
      }
      const saved = (await res.json()) as { id: string; refNo: string; replaced: string | null };
      setSuspendNote(null);
      change(emptyCart(props.walkIn));
      setSavedQuote(kind === "quotation" ? { id: saved.id, refNo: saved.refNo } : null);
      setMessage({
        tone: "info",
        text: saved.replaced
          ? t("pos.saveCart.replaced", { ref: saved.refNo, old: saved.replaced })
          : t(`pos.saveCart.saved.${kind}`, { ref: saved.refNo }),
      });
      if (kind === "suspended" || opened?.kind === "suspended") void countSuspended();
      focusSearch();
    } catch {
      setRefusal(`${t("pos.saveCart.refused")} ${t("pos.saveCart.offline")}`);
    } finally {
      setSaving(false);
    }
  }

  /** D80: open a saved cart of one's own into the empty counter. */
  async function openDraft(id: string) {
    if (locked || saving) return;
    if (hasCart) {
      setMessage({ tone: "error", text: t("pos.openCart.busy") });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/sale-drafts/${id}/cart`);
      if (!res.ok) {
        const problem = ((await res.json().catch(() => null)) as Problem | null)?.error;
        setMessage({ tone: "error", text: problem?.message ?? t("users.genericError") });
        return;
      }
      const data = (await res.json()) as DraftCartData;
      const { cart: opened, missing } = cartFromDraft(data, props.walkIn, newKey);
      cartRef.current = opened;
      change(opened);
      setSavedQuote(null);
      setRecentOpen(false);
      setSuspendedOpen(false);
      setMessage({
        tone: missing ? "error" : "info",
        text:
          t("pos.openCart.opened", { ref: data.draft.refNo }) +
          (missing ? ` ${t("pos.openCart.missing", { count: String(missing) })}` : ""),
      });
      focusSearch();
    } catch {
      setMessage({ tone: "error", text: t("pos.saveCart.offline") });
    } finally {
      setSaving(false);
    }
  }

  const post = useCallback(
    async (attempt: Pending) => {
      setPhase({ kind: "posting" });
      setPaymentError(null);
      try {
        const res = await fetch("/api/v1/sales", {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": attempt.key },
          body: JSON.stringify(attempt.body),
          signal: AbortSignal.timeout(POST_TIMEOUT_MS),
        });
        if (res.ok) {
          const result = (await res.json()) as SaleResult;
          const sold = { id: result.id, invoiceNo: result.invoiceNo };
          try {
            window.sessionStorage.setItem(lastKey(props.register.id), JSON.stringify(sold));
          } catch {
            // Without storage only the reprint after a reload is lost.
          }
          setLast(sold);
          setPending(null);
          setPayment(null);
          setCart(emptyCart(props.walkIn));
          setPhase({ kind: "done", result });
          if (autoPrint) {
            printReceipt(result.id, paper);
            setPrinting(result.invoiceNo);
          }
          if (attempt.body.draftId) void countSuspended();
          return;
        }
        // A server fault says nothing about the sale: ask again with the same key.
        if (res.status >= 500) {
          setPayment(null);
          setPhase({ kind: "unknown" });
          return;
        }
        const problem = ((await res.json().catch(() => null)) as Problem | null)?.error;
        const fields: Record<string, string> = {};
        let inDialog: string | null = null;
        if (Array.isArray(problem?.details)) {
          for (const d of problem.details) {
            const m = /^lines\.(\d+)\.(\w+)/.exec(d.path);
            const line = m ? cartRef.current.lines[Number(m[1])] : undefined;
            if (line && m) {
              const field =
                m[2] === "unitPrice"
                  ? "price"
                  : m[2] === "unitId"
                    ? "unit"
                    : m[2] === "batchId" || m[2] === "lotReason"
                      ? "lot"
                      : m[2];
              fields[`${line.key}.${field === "productId" ? "quantity" : field}`] ??= d.message;
            } else if (d.path.startsWith("payments")) inDialog ??= d.message;
            else if (d.path.startsWith("discount")) fields.discount ??= d.message;
            else if (d.path.startsWith("shipping")) fields.shipping ??= d.message;
            else fields.general ??= d.message;
          }
        }
        const text = problem?.message ?? t("users.genericError");
        setPending(null);
        setPhase({ kind: "idle" });
        if (inDialog && !Object.keys(fields).length) {
          setPaymentError(inDialog);
          return;
        }
        if (problem?.code === "CREDIT_LIMIT") {
          setPaymentError(text);
          return;
        }
        // The refusal concerns the cart: back to it, with the reason where it belongs and
        // the products as they are now (a price or the stock changed under the cart).
        setPayment(null);
        const fresh = await currentProducts(cartRef.current);
        const next = refreshProducts(cartRef.current, fresh);
        cartRef.current = next;
        setCart(next);
        setServerErrors(fields);
        setRefusal(fields.general ?? `${t("pos.refused")} ${text}`);
        void reloadPanel();
      } catch {
        setPayment(null);
        setPhase({ kind: "unknown" });
      }
    },
    [
      props.walkIn,
      props.register.id,
      reloadPanel,
      currentProducts,
      countSuspended,
      autoPrint,
      paper,
    ],
  );

  function finalize(rows: PaymentRow[], notes: { note: string; staffNote: string }) {
    if (phase.kind !== "idle") return;
    if (total === null) return;
    const attempt = { key: newKey(), body: saleBody(cart, rows, notes, total) };
    setPending(attempt);
    void post(attempt);
  }

  // Keys that never collide with typing: F2 search, F9 payment.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "F2") {
        e.preventDefault();
        focusSearch();
      } else if (e.key === "F9") {
        e.preventDefault();
        document.getElementById(`${uid}-pay-multiple`)?.click();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusSearch, uid]);

  useEffect(() => {
    const d = cancelRef.current;
    if (!d) return;
    if (confirmCancel && !d.open) d.showModal();
    if (!confirmCancel && d.open) d.close();
  }, [confirmCancel]);
  useEffect(() => {
    const d = statusRef.current;
    if (!d) return;
    const show = phase.kind === "unknown" || (phase.kind === "posting" && !payment);
    if (show && !d.open) d.showModal();
    if (!show && d.open) d.close();
  }, [phase.kind, payment]);
  useEffect(() => {
    if (customerOpen) customerRef.current?.focus();
  }, [customerOpen]);
  useEffect(() => {
    const d = suspendRef.current;
    if (!d) return;
    if (suspendNote !== null && !d.open) d.showModal();
    if (suspendNote === null && d.open) d.close();
  }, [suspendNote]);
  useEffect(() => {
    if (phase.kind === "done") printRef.current?.focus();
  }, [phase.kind]);

  if (phase.kind === "done") {
    const r = phase.result;
    const rows: [string, string, number][] = [
      ["total", t("pos.done.total"), r.total],
      // What the customer handed over (payments are kept net of change), so the change adds up.
      ...(r.change > 0
        ? ([["received", t("pos.done.received"), r.paid + r.change]] as [string, string, number][])
        : []),
      ["paid", t("pos.done.paid"), r.paid],
      ["change", t("pos.done.change"), r.change],
      ...(r.due > 0 ? ([["due", t("pos.done.due"), r.due]] as [string, string, number][]) : []),
    ];
    return (
      <section
        aria-labelledby={`${uid}-done`}
        className="mx-auto mt-6 w-full max-w-md rounded-xl border border-emerald-300 bg-white p-5 shadow-sm"
      >
        <h2 id={`${uid}-done`} role="status" className="text-xl font-semibold text-navy">
          {t("pos.done.title", { invoice: r.invoiceNo })}
        </h2>
        <dl id="pos-done" className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {rows.map(([key, name, value]) => (
            <div key={key} className="contents">
              <dt className="text-muted">{name}</dt>
              <dd
                data-figure={key}
                className={`text-right tabular-nums ${key === "change" ? "text-2xl font-bold text-navy" : "font-semibold"}`}
              >
                {formatTaka(value)}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            ref={printRef}
            type="button"
            onClick={() => {
              printReceipt(r.id, "80mm");
              setPrinting(r.invoiceNo);
            }}
            className="inline-flex h-10 items-center gap-1.5 rounded-md bg-navy px-4 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Printer aria-hidden className="size-4" />
            {t("sales.receipt.print")}
          </button>
          <button
            type="button"
            onClick={() => {
              printReceipt(r.id, "a4");
              setPrinting(r.invoiceNo);
            }}
            className="h-10 rounded-md border border-line px-4 text-sm font-semibold text-blue-700 hover:bg-slate-50"
          >
            {t("sales.receipt.printA4")}
          </button>
          <Link
            href={`/sales/${r.id}`}
            className="h-10 rounded-md border border-line px-4 text-sm leading-10 font-semibold text-blue-700"
          >
            {t("pos.done.view")}
          </Link>
          <button
            ref={newSaleRef}
            type="button"
            onClick={() => {
              setMessage(null);
              setPrinting(null);
              setPhase({ kind: "idle" });
              void reloadPanel();
            }}
            className="h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800"
          >
            {t("pos.done.new")}
          </button>
        </div>
        {printing && (
          <p role="status" className="mt-3 text-right text-sm text-muted">
            {t("pos.printing", { invoice: printing })}
          </p>
        )}
      </section>
    );
  }

  const group = cart.customer.groupDiscountBp;
  const groupText = formatPercentBp(group);
  const groupApplied =
    group > 0 && cart.discountType === "percent" && cart.discountValue.trim() === groupText;
  const lineError = (l: CartLine, field: string) =>
    figures.errors[`${l.key}.${field}`] ?? serverErrors[`${l.key}.${field}`];
  const payDisabled = locked || saving || !hasCart;
  const payButton =
    "h-11 rounded-md px-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <div className="flex flex-col gap-3 pb-64 sm:pb-40 lg:pb-28">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-semibold text-navy">{t("pos.title")}</h1>
          <p className="text-sm text-muted">
            {t("pos.sellingAt", { branch: props.register.branchName })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {last && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">{t("pos.last", { invoice: last.invoiceNo })}</span>
              <button
                type="button"
                id="pos-print-last"
                onClick={() => {
                  printReceipt(last.id, paper);
                  setMessage({
                    tone: "info",
                    text: t("pos.printing", { invoice: last.invoiceNo }),
                  });
                }}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <Printer aria-hidden className="size-4" />
                {t("pos.last.print")}
              </button>
            </p>
          )}
          <button
            type="button"
            id="pos-suspended-open"
            disabled={locked}
            onClick={() => setSuspendedOpen(true)}
            className="inline-flex items-center gap-1 text-sm font-semibold text-amber-800 hover:underline disabled:opacity-50"
          >
            <PauseCircle aria-hidden className="size-4" />
            {t("pos.suspended.button", { count: String(suspendedCount) })}
          </button>
          <button
            type="button"
            id="pos-recent-open"
            disabled={locked}
            onClick={() => setRecentOpen(true)}
            className="inline-flex items-center gap-1 text-sm font-semibold text-blue-700 hover:underline disabled:opacity-50"
          >
            <History aria-hidden className="size-4" />
            {t("pos.recent")}
          </button>
          <Link
            href="/registers/current"
            className="text-sm font-semibold text-blue-700 hover:underline"
          >
            {t("pos.register")}
          </Link>
        </div>
      </div>
      {cart.draft && (
        <p
          id="pos-opened"
          role="status"
          className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-900"
        >
          {t(`pos.openCart.banner.${cart.draft.kind}`, { ref: cart.draft.refNo })}
        </p>
      )}
      {savedQuote && (
        <p
          id="pos-saved-quote"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm"
        >
          <span>{t("pos.saveCart.printQuote", { ref: savedQuote.refNo })}</span>
          <button
            type="button"
            onClick={() => printQuotation(savedQuote.id, "80mm")}
            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
          >
            <Printer aria-hidden className="size-4" />
            {t("sales.receipt.print")}
          </button>
          <button
            type="button"
            onClick={() => printQuotation(savedQuote.id, "a4")}
            className="font-semibold text-blue-700 hover:underline"
          >
            {t("sales.receipt.printA4")}
          </button>
        </p>
      )}
      {props.otherBranch && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900"
        >
          {t("pos.otherBranch", {
            current: props.otherBranch,
            branch: props.register.branchName,
          })}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={`${card} min-w-0`} aria-label={t("pos.cart")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <span className={label}>{t("pos.customer")}</span>
              {customerOpen ? (
                <div className="relative">
                  <input
                    ref={customerRef}
                    role="combobox"
                    aria-expanded={!!customers?.length}
                    aria-controls={`${uid}-customers`}
                    aria-label={t("pos.customer.search")}
                    placeholder={t("pos.customer.search")}
                    value={customerText}
                    maxLength={100}
                    onChange={(e) => setCustomerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setCustomerOpen(false);
                        focusSearch();
                      } else if (e.key === "Enter" && customers?.length === 1) {
                        setCustomer(customers[0]!);
                      }
                    }}
                    className={input}
                  />
                  <ul
                    id={`${uid}-customers`}
                    role="listbox"
                    aria-label={t("pos.customer")}
                    className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-line bg-white shadow-lg"
                  >
                    {customers?.length === 0 && (
                      <li className="px-3 py-2 text-sm text-muted">{t("pos.customer.none")}</li>
                    )}
                    {customers?.map((c) => (
                      <li key={c.id} role="option" aria-selected={c.id === cart.customer.id}>
                        <button
                          type="button"
                          onClick={() => setCustomer(c)}
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-100 focus:bg-slate-100"
                        >
                          <span className="font-medium">{c.name}</span>{" "}
                          <span className="text-muted">
                            {c.code}
                            {c.mobile ? ` · ${c.mobile}` : ""}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={locked}
                    aria-label={`${t("pos.customer.change")}: ${cart.customer.name}`}
                    onClick={() => setCustomerOpen(true)}
                    className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-white px-3 text-left text-sm hover:bg-slate-50"
                  >
                    <UserRound aria-hidden className="size-4 shrink-0 text-muted" />
                    <span id="pos-customer" className="truncate font-medium">
                      {cart.customer.name}
                    </span>
                  </button>
                  {!cart.customer.isDefault && (
                    <button
                      type="button"
                      disabled={locked}
                      aria-label={t("pos.customer.walkIn")}
                      title={t("pos.customer.walkIn")}
                      onClick={() => setCustomer(props.walkIn)}
                      className="grid size-10 shrink-0 place-items-center rounded-md border border-line hover:bg-slate-50"
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  )}
                </div>
              )}
              {!cart.customer.isDefault && (
                <p id="pos-customer-facts" className="mt-1 text-xs text-muted">
                  {[
                    cart.customer.code,
                    cart.customer.due > 0
                      ? t("pos.customer.due", { due: formatTaka(cart.customer.due) })
                      : null,
                    (cart.customer.advance ?? 0) > 0
                      ? t("pos.customer.advance", {
                          amount: formatTaka(cart.customer.advance ?? 0),
                        })
                      : null,
                    cart.customer.creditLimit !== null
                      ? t("pos.customer.limit", { limit: formatTaka(cart.customer.creditLimit) })
                      : null,
                    cart.customer.groupName && group > 0
                      ? t("pos.customer.group", {
                          group: cart.customer.groupName,
                          percent: groupText,
                        })
                      : cart.customer.groupName,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </div>
            <div>
              <label htmlFor={`${uid}-agent`} className={label}>
                {t("pos.agent")}
              </label>
              <select
                id={`${uid}-agent`}
                value={cart.agentId ?? ""}
                disabled={locked}
                onChange={(e) => change({ ...cart, agentId: e.target.value || null })}
                className={input}
              >
                <option value="">{t("pos.agent.none")}</option>
                {props.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="relative mt-3">
            <label htmlFor={`${uid}-search`} className={label}>
              {t("pos.search")}
            </label>
            <div className="relative">
              <ScanBarcode
                aria-hidden
                className="pointer-events-none absolute top-3 left-3 size-5 text-muted"
              />
              <input
                id={`${uid}-search`}
                ref={searchRef}
                role="combobox"
                aria-expanded={!!hits?.length}
                aria-controls={`${uid}-hits`}
                aria-activedescendant={hits?.length ? `${uid}-hit-${active}` : undefined}
                aria-describedby={`${uid}-search-hint`}
                autoComplete="off"
                disabled={locked}
                placeholder={t("pos.search.placeholder")}
                value={text}
                maxLength={100}
                onChange={(e) => {
                  setText(e.target.value);
                  if (!e.target.value.trim()) setHits(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    submitSearch();
                  } else if (e.key === "ArrowDown" && hits?.length) {
                    e.preventDefault();
                    setActive((a) => Math.min(a + 1, hits.length - 1));
                  } else if (e.key === "ArrowUp" && hits?.length) {
                    e.preventDefault();
                    setActive((a) => Math.max(a - 1, 0));
                  } else if (e.key === "Escape") {
                    setText("");
                    setHits(null);
                  }
                }}
                className={`${input} h-11 pl-10 text-base`}
              />
            </div>
            <p id={`${uid}-search-hint`} className="mt-1 text-xs text-muted">
              {t("pos.search.hint")}
            </p>
            {hits && hits.length > 0 && text.trim() !== "" && (
              <ul
                id={`${uid}-hits`}
                role="listbox"
                aria-label={t("pos.search.results")}
                className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-md border border-line bg-white shadow-lg"
              >
                {hits.map((p, i) => (
                  <li
                    key={p.id}
                    id={`${uid}-hit-${i}`}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(p);
                    }}
                    className={`flex cursor-pointer flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-sm ${i === active ? "bg-blue-50" : ""}`}
                  >
                    <span>
                      <span className="font-medium">{p.name}</span>
                      {p.strength ? ` ${p.strength}` : ""}{" "}
                      <span className="text-muted">{p.sku}</span>
                    </span>
                    <span className="tabular-nums">
                      {formatTaka(p.sellingPrice)} ·{" "}
                      <span className={p.sellable < 1 ? "font-semibold text-danger" : "text-muted"}>
                        {p.sellable < 1
                          ? t("pos.outOfStock")
                          : t("pos.stock", { quantity: String(p.sellable) })}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p
            id="pos-message"
            role="status"
            aria-live="polite"
            className={`mt-2 min-h-5 text-sm ${message?.tone === "error" ? "font-semibold text-danger" : "text-emerald-800"}`}
          >
            {message?.text}
          </p>
          {refusal && (
            <p
              id="pos-refusal"
              role="alert"
              className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
            >
              {refusal}
            </p>
          )}

          {!hasCart ? (
            <p className="mt-3 rounded-md border border-dashed border-line px-3 py-8 text-center text-sm text-muted">
              {t("pos.cart.empty")}
            </p>
          ) : (
            <div
              className="relative mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-blue-700"
              role="group"
              aria-label={t("pos.cart")}
            >
              <table
                id="pos-cart"
                className={`w-full border-collapse text-sm ${props.canDiscount ? "min-w-[40rem]" : "min-w-[29rem]"}`}
              >
                <thead>
                  <tr className="border-b border-line bg-slate-50 text-left text-navy">
                    <th scope="col" className="px-2 py-2 font-semibold">
                      {t("pos.col.product")}
                    </th>
                    <th scope="col" className="px-2 py-2 font-semibold">
                      {t("pos.col.quantity")}
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      {t("pos.col.price")}
                    </th>
                    {props.canDiscount && (
                      <th scope="col" className="px-2 py-2 font-semibold">
                        {t("pos.col.discount")}
                      </th>
                    )}
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      {t("pos.col.total")}
                    </th>
                    <th scope="col" className="px-2 py-2">
                      <span className="sr-only">{t("common.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {cart.lines.map((l, i) => {
                    const name = l.product.name;
                    const line = figures.totals?.lines[i];
                    const short = shortfalls[l.key];
                    const soon =
                      l.product.nextExpiry !== null &&
                      daysUntil(l.product.nextExpiry, props.today) <= props.expiryAlertDays;
                    const errors = ["quantity", "unit", "price", "discount", "lot"]
                      .map((f) => lineError(l, f))
                      .filter(Boolean);
                    return (
                      <tr key={l.key} data-line={name} className="border-b border-line/70">
                        <th scope="row" className="px-2 py-2 text-left align-top font-medium">
                          {name}
                          {l.product.strength ? ` ${l.product.strength}` : ""}
                          <span className="block text-xs font-normal text-muted">
                            {l.product.sku}
                          </span>
                          {l.product.nextExpiry && !l.lot && (
                            <span
                              className={`block text-xs font-normal ${soon ? "font-semibold text-amber-800" : "text-muted"}`}
                            >
                              {t("pos.expires", {
                                date: formatDisplayDate(l.product.nextExpiry),
                              })}
                            </span>
                          )}
                          {l.lot && (
                            <span className="block text-xs font-normal" data-line-lot>
                              {t("pos.lot.chosen", {
                                lot: l.lot.lotNumber ?? t("sales.lot.noNumber"),
                                expiry: l.lot.expiryDate
                                  ? t("sales.lot.expiry", {
                                      date: formatDisplayDate(l.lot.expiryDate),
                                    })
                                  : t("sales.lot.noExpiry"),
                              })}
                            </span>
                          )}
                          {props.canChooseLot && (
                            <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs font-normal">
                              <button
                                type="button"
                                disabled={locked}
                                aria-label={t(l.lot ? "pos.lot.change" : "pos.lot.choose", {
                                  name,
                                })}
                                onClick={() => setLotFor(l.key)}
                                className="min-h-6 font-semibold text-blue-700 underline-offset-2 hover:underline disabled:opacity-50"
                              >
                                {t(l.lot ? "pos.lot.changeShort" : "pos.lot.chooseShort")}
                              </button>
                              {l.lot && (
                                <button
                                  type="button"
                                  disabled={locked}
                                  aria-label={t("pos.lot.clear", { name })}
                                  onClick={() => {
                                    change(updateLine(cart, l.key, { lot: null }));
                                    focusSearch();
                                  }}
                                  className="min-h-6 font-semibold text-blue-700 underline-offset-2 hover:underline disabled:opacity-50"
                                >
                                  {t("pos.lot.clearShort")}
                                </button>
                              )}
                            </span>
                          )}
                          {short !== undefined && (
                            <span className="block text-xs font-semibold text-danger">
                              {t("pos.line.only", {
                                quantity: String(short),
                                unit: l.product.unitName,
                              })}
                            </span>
                          )}
                          {errors.map((e) => (
                            <span key={e} role="alert" className="block text-xs text-danger">
                              {e}
                            </span>
                          ))}
                        </th>
                        <td className="px-2 py-2 align-top">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={locked}
                              aria-label={t("pos.line.less", { name })}
                              onClick={() => change(stepQuantity(cart, l.key, -1))}
                              className="grid size-9 shrink-0 place-items-center rounded-md border border-line hover:bg-slate-50"
                            >
                              <Minus aria-hidden className="size-4" />
                            </button>
                            <input
                              aria-label={t("pos.line.quantity", { name })}
                              aria-invalid={!!lineError(l, "quantity") || short !== undefined}
                              inputMode="numeric"
                              maxLength={6}
                              disabled={locked}
                              value={l.quantity}
                              onChange={(e) =>
                                change(updateLine(cart, l.key, { quantity: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") focusSearch();
                              }}
                              className={`${small} w-16 text-center tabular-nums`}
                            />
                            <button
                              type="button"
                              disabled={locked}
                              aria-label={t("pos.line.more", { name })}
                              onClick={() => change(stepQuantity(cart, l.key, 1))}
                              className="grid size-9 shrink-0 place-items-center rounded-md border border-line hover:bg-slate-50"
                            >
                              <Plus aria-hidden className="size-4" />
                            </button>
                          </div>
                          {l.product.packs.length > 0 ? (
                            <select
                              aria-label={t("pos.line.unit", { name })}
                              disabled={locked}
                              value={l.unitId}
                              onChange={(e) =>
                                change(updateLine(cart, l.key, { unitId: e.target.value }))
                              }
                              className={`${small} mt-1`}
                            >
                              <option value={l.product.unitId}>{l.product.unitName}</option>
                              {l.product.packs.map((p) => (
                                <option key={p.unitId} value={p.unitId}>
                                  {p.unitName} ({p.quantity})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="mt-1 block text-xs text-muted">
                              {l.product.unitName}
                            </span>
                          )}
                          {packQuantity(l) > 1 && line && (
                            <span className="block text-xs text-muted">
                              {t("sales.line.units", { quantity: String(line.quantity) })}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right align-top tabular-nums">
                          {props.canPrice ? (
                            <>
                              <input
                                aria-label={t("pos.line.price", { name })}
                                aria-invalid={!!lineError(l, "price")}
                                inputMode="decimal"
                                maxLength={14}
                                disabled={locked}
                                value={
                                  l.price ?? formatTaka(l.product.sellingPrice, { symbol: false })
                                }
                                onChange={(e) =>
                                  change(
                                    updateLine(cart, l.key, {
                                      price: e.target.value.trim() === "" ? "" : e.target.value,
                                    }),
                                  )
                                }
                                onBlur={() => {
                                  if (l.price !== null && l.price.trim() === "") {
                                    change(updateLine(cart, l.key, { price: null }));
                                  }
                                }}
                                className={`${small} w-24 text-right tabular-nums`}
                              />
                              {l.price !== null && l.price.trim() !== "" && (
                                <span className="block text-xs text-muted">
                                  {t("pos.line.listPrice", {
                                    price: formatTaka(l.product.sellingPrice),
                                  })}
                                </span>
                              )}
                            </>
                          ) : (
                            formatTaka(l.product.sellingPrice)
                          )}
                        </td>
                        {props.canDiscount && (
                          <td className="px-2 py-2 align-top">
                            <div className="flex gap-1">
                              <select
                                aria-label={t("pos.line.discountType", { name })}
                                disabled={locked}
                                value={l.discountType}
                                onChange={(e) =>
                                  change(
                                    updateLine(cart, l.key, {
                                      discountType: e.target.value as DiscountType,
                                      ...(e.target.value === "none" ? { discountValue: "" } : {}),
                                    }),
                                  )
                                }
                                className={`${small} w-20`}
                              >
                                <option value="none">{t("pos.discount.none")}</option>
                                <option value="fixed">{t("pos.discount.fixed")}</option>
                                <option value="percent">{t("pos.discount.percent")}</option>
                              </select>
                              {l.discountType !== "none" && (
                                <input
                                  aria-label={t("pos.line.discountValue", { name })}
                                  aria-invalid={!!lineError(l, "discount")}
                                  inputMode="decimal"
                                  maxLength={14}
                                  disabled={locked}
                                  value={l.discountValue}
                                  onChange={(e) =>
                                    change(
                                      updateLine(cart, l.key, { discountValue: e.target.value }),
                                    )
                                  }
                                  className={`${small} w-20 text-right tabular-nums`}
                                />
                              )}
                            </div>
                            {line && line.discountAmount > 0 && (
                              <span className="mt-1 block text-xs text-muted tabular-nums">
                                - {formatTaka(line.discountAmount)}
                              </span>
                            )}
                          </td>
                        )}
                        <td
                          data-figure="lineTotal"
                          className="px-2 py-2 text-right align-top font-semibold tabular-nums"
                        >
                          {line ? formatTaka(line.lineTotal) : "—"}
                        </td>
                        <td className="px-2 py-2 text-right align-top">
                          <button
                            type="button"
                            disabled={locked}
                            aria-label={t("pos.line.remove", { name })}
                            onClick={() => {
                              change(removeLine(cart, l.key));
                              focusSearch();
                            }}
                            className="grid size-9 place-items-center rounded-md text-red-700 hover:bg-red-50"
                          >
                            <Trash2 aria-hidden className="size-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div
            id="pos-totals"
            className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-t border-line pt-3 text-sm"
          >
            <dl className="flex flex-wrap gap-x-6 gap-y-2">
              <div>
                <dt className="text-muted">{t("pos.items")}</dt>
                <dd data-figure="items" className="font-semibold tabular-nums">
                  {figures.items}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{t("pos.subtotal")}</dt>
                <dd data-figure="subtotal" className="font-semibold tabular-nums">
                  {figures.totals ? formatTaka(figures.totals.subtotal) : "—"}
                </dd>
              </div>
              {figures.totals && figures.totals.discountAmount > 0 && (
                <div>
                  <dt className="text-muted">{t("pos.col.discount")}</dt>
                  <dd data-figure="discount" className="font-semibold tabular-nums">
                    - {formatTaka(figures.totals.discountAmount)}
                  </dd>
                </div>
              )}
              {figures.totals &&
                chargeRows({
                  taxName: tax?.name ?? null,
                  taxRateBp: tax?.rateBp ?? 0,
                  ...figures.totals,
                }).map(([key, name, value]) => (
                  <div key={key}>
                    <dt className="text-muted">{name}</dt>
                    <dd data-figure={key} className="font-semibold tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
            </dl>
            <div className="flex flex-wrap items-end gap-2">
              {props.canPrice && props.charges.taxRates.length > 0 && (
                <div>
                  <label htmlFor={`${uid}-tax`} className={label}>
                    {t("charges.tax")}
                  </label>
                  <select
                    id={`${uid}-tax`}
                    disabled={locked}
                    value={tax?.id ?? ""}
                    onChange={(e) => change({ ...cart, taxRateId: e.target.value || null })}
                    className={`${small} w-36`}
                  >
                    <option value="">{t("charges.noTax")}</option>
                    {props.charges.taxRates.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} ({formatPercentBp(x.rateBp)}%)
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor={`${uid}-shipping`} className={label}>
                  {t("charges.shipping")}
                </label>
                <input
                  id={`${uid}-shipping`}
                  aria-invalid={!!(figures.errors.shipping ?? serverErrors.shipping)}
                  aria-describedby={
                    (figures.errors.shipping ?? serverErrors.shipping)
                      ? `${uid}-shipping-err`
                      : undefined
                  }
                  inputMode="decimal"
                  maxLength={12}
                  placeholder="0.00"
                  disabled={locked}
                  value={cart.shipping ?? ""}
                  onChange={(e) => change({ ...cart, shipping: e.target.value })}
                  className={`${small} w-24 text-right tabular-nums`}
                />
              </div>
              {(cart.shipping?.trim() || cart.shippingNote) && (
                <div>
                  <label htmlFor={`${uid}-shipping-note`} className={label}>
                    {t("charges.shippingNote")}
                  </label>
                  <input
                    id={`${uid}-shipping-note`}
                    maxLength={200}
                    disabled={locked}
                    value={cart.shippingNote ?? ""}
                    onChange={(e) => change({ ...cart, shippingNote: e.target.value })}
                    className={`${small} w-44`}
                  />
                </div>
              )}
              {props.canDiscount ? (
                <fieldset className="flex items-end gap-1">
                  <legend className="mb-1 text-sm font-semibold">{t("pos.discount")}</legend>
                  <select
                    aria-label={t("pos.discount.type")}
                    disabled={locked}
                    value={cart.discountType}
                    onChange={(e) =>
                      change({
                        ...cart,
                        discountType: e.target.value as DiscountType,
                        ...(e.target.value === "none" ? { discountValue: "" } : {}),
                      })
                    }
                    className={`${small} w-28`}
                  >
                    <option value="none">{t("pos.discount.none")}</option>
                    <option value="fixed">{t("pos.discount.fixed")}</option>
                    <option value="percent">{t("pos.discount.percent")}</option>
                  </select>
                  {cart.discountType !== "none" && (
                    <input
                      aria-label={t("pos.discount.value")}
                      aria-invalid={!!(figures.errors.discount ?? serverErrors.discount)}
                      inputMode="decimal"
                      maxLength={14}
                      disabled={locked}
                      value={cart.discountValue}
                      onChange={(e) => change({ ...cart, discountValue: e.target.value })}
                      className={`${small} w-24 text-right tabular-nums`}
                    />
                  )}
                </fieldset>
              ) : (
                groupApplied && (
                  <p className="text-sm font-semibold">
                    {t("pos.discount.groupApplied", { percent: groupText })}
                  </p>
                )
              )}
              {group > 0 && !groupApplied && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() =>
                    change({ ...cart, discountType: "percent", discountValue: groupText })
                  }
                  className="h-9 rounded-md border border-blue-700 px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                >
                  {t("pos.discount.group", { percent: groupText })}
                </button>
              )}
              {groupApplied && !props.canDiscount && (
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => change({ ...cart, discountType: "none", discountValue: "" })}
                  className="h-9 rounded-md border border-line px-3 text-sm"
                >
                  {t("pos.discount.remove")}
                </button>
              )}
            </div>
          </div>
          {(figures.errors.discount ?? serverErrors.discount) && (
            <p role="alert" className="mt-1 text-right text-xs text-danger">
              {figures.errors.discount ?? serverErrors.discount}
            </p>
          )}
          {(figures.errors.shipping ?? serverErrors.shipping) && (
            <p
              id={`${uid}-shipping-err`}
              role="alert"
              className="mt-1 text-right text-xs text-danger"
            >
              {t("charges.shipping")}: {figures.errors.shipping ?? serverErrors.shipping}
            </p>
          )}
        </section>

        <section className={`${card} min-w-0`} aria-labelledby={`${uid}-products`}>
          <h2 id={`${uid}-products`} className="sr-only">
            {t("pos.products")}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={`${uid}-category`} className="sr-only">
                {t("pos.filter.category")}
              </label>
              <select
                id={`${uid}-category`}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={input}
              >
                <option value="">{t("pos.filter.allCategories")}</option>
                {props.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-brand`} className="sr-only">
                {t("pos.filter.brand")}
              </label>
              <select
                id={`${uid}-brand`}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                className={input}
              >
                <option value="">{t("pos.filter.allBrands")}</option>
                {props.brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {products.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{t("pos.products.empty")}</p>
          ) : (
            <ul
              id="pos-products"
              className="mt-3 grid max-h-[34rem] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3"
            >
              {products.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    disabled={locked}
                    aria-disabled={p.sellable < 1}
                    onClick={() => {
                      pick(p);
                      focusSearch();
                    }}
                    className={`flex h-full w-full flex-col rounded-md border border-line p-2 text-left text-sm hover:border-brand-blue hover:bg-blue-50 ${p.sellable < 1 ? "bg-slate-50 text-slate-600" : "bg-white"}`}
                  >
                    <span className="font-medium break-words">
                      {p.name}
                      {p.strength ? ` ${p.strength}` : ""}
                    </span>
                    <span className="text-xs text-muted">{p.sku}</span>
                    <span className="mt-1 font-semibold tabular-nums">
                      {formatTaka(p.sellingPrice)}
                    </span>
                    <span
                      className={`text-xs ${p.sellable < 1 ? "font-semibold text-danger" : "text-muted"}`}
                    >
                      {p.sellable < 1
                        ? t("pos.outOfStock")
                        : t("pos.stock", { quantity: String(p.sellable) })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div
        id="pos-bar"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white px-3 py-2 shadow-[0_-2px_8px_rgba(3,19,54,0.08)] lg:left-[var(--sidebar-width,0px)]"
      >
        <div className="mx-auto flex max-w-screen-2xl flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="grid min-w-0 grid-cols-3 gap-2 sm:flex sm:flex-wrap">
            <button
              type="button"
              id="pos-save-draft"
              disabled={payDisabled || saving}
              onClick={() => void saveCart("draft")}
              className={`${payButton} inline-flex items-center justify-center gap-1 bg-sky-700 hover:bg-sky-800`}
            >
              <FilePen aria-hidden className="size-4" />
              {t("pos.saveCart.draft")}
            </button>
            <button
              type="button"
              id="pos-save-quotation"
              disabled={payDisabled || saving}
              onClick={() => void saveCart("quotation")}
              className={`${payButton} inline-flex items-center justify-center gap-1 bg-amber-700 hover:bg-amber-800`}
            >
              <FileText aria-hidden className="size-4" />
              {t("pos.saveCart.quotation")}
            </button>
            <button
              type="button"
              id="pos-save-suspend"
              disabled={payDisabled || saving}
              onClick={() => setSuspendNote(cart.note ?? "")}
              className={`${payButton} inline-flex items-center justify-center gap-1 bg-pink-700 hover:bg-pink-800`}
            >
              <ClipboardList aria-hidden className="size-4" />
              {t("pos.saveCart.suspend")}
            </button>
            <button
              type="button"
              disabled={payDisabled}
              onClick={() => openPayment("cash")}
              className={`${payButton} bg-emerald-700 hover:bg-emerald-800`}
            >
              {t("pos.pay.cash")}
            </button>
            <button
              type="button"
              disabled={payDisabled}
              onClick={() => openPayment("card")}
              className={`${payButton} bg-rose-700 hover:bg-rose-800`}
            >
              {t("pos.pay.card")}
            </button>
            <button
              type="button"
              disabled={payDisabled}
              onClick={() => openPayment("credit")}
              className={`${payButton} bg-violet-700 hover:bg-violet-800`}
            >
              {t("pos.pay.credit")}
            </button>
            <button
              id={`${uid}-pay-multiple`}
              type="button"
              disabled={payDisabled}
              onClick={() => openPayment("multiple")}
              className={`${payButton} bg-navy hover:bg-slate-800`}
            >
              {t("pos.pay.multiple")}
            </button>
            <button
              type="button"
              disabled={payDisabled}
              onClick={() => setConfirmCancel(true)}
              className="h-11 rounded-md border border-red-700 px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("pos.cancel")}
            </button>
          </div>
          <p className="flex items-baseline justify-between gap-3 rounded-md bg-navy px-4 py-1.5 text-white sm:py-2">
            <span className="text-sm">{t("pos.payable")}</span>
            <span id="pos-payable" aria-live="polite" className="text-2xl font-bold tabular-nums">
              {total === null ? (hasCart ? "—" : formatTaka(0)) : formatTaka(total)}
            </span>
          </p>
        </div>
      </div>

      {payment && total !== null && (
        <PaymentDialog
          total={total}
          items={figures.items}
          customer={cart.customer}
          initial={payment}
          busy={phase.kind === "posting"}
          error={paymentError}
          onClose={() => {
            if (phase.kind === "posting") return;
            setPayment(null);
            focusSearch();
          }}
          onFinalize={finalize}
        />
      )}

      {lotFor !== null &&
        (() => {
          const l = cart.lines.find((x) => x.key === lotFor);
          if (!l) return null;
          const n = /^\d{1,6}$/.test(l.quantity.trim()) ? Number(l.quantity.trim()) : 0;
          return (
            <LotDialog
              productId={l.product.id}
              productName={l.product.name}
              unitName={l.product.unitName}
              wanted={n * (l.product.packs.find((p) => p.unitId === l.unitId)?.quantity ?? 1)}
              current={l.lot ?? null}
              onClose={() => {
                setLotFor(null);
                focusSearch();
              }}
              onChoose={(lot) => {
                change(updateLine(cart, l.key, { lot }));
                setLotFor(null);
                focusSearch();
              }}
            />
          );
        })()}

      {recentOpen && (
        <RecentDialog
          busy={saving}
          onClose={() => {
            setRecentOpen(false);
            focusSearch();
          }}
          onOpen={(id) => void openDraft(id)}
          onPrintSale={(id, invoiceNo) => {
            printReceipt(id, paper);
            setMessage({ tone: "info", text: t("pos.printing", { invoice: invoiceNo }) });
          }}
          onPrintQuotation={(id, refNo) => {
            printQuotation(id, "80mm");
            setMessage({ tone: "info", text: t("pos.printing", { invoice: refNo }) });
          }}
        />
      )}
      {suspendedOpen && (
        <SuspendedDialog
          busy={saving}
          onClose={() => {
            setSuspendedOpen(false);
            focusSearch();
          }}
          onOpen={(id) => void openDraft(id)}
          onChanged={() => void countSuspended()}
        />
      )}

      <dialog
        ref={suspendRef}
        id="pos-suspend"
        aria-labelledby={`${uid}-suspend`}
        onClose={() => setSuspendNote(null)}
        className="m-auto w-[min(28rem,94vw)] rounded-xl p-5 backdrop:bg-black/50"
      >
        <h2 id={`${uid}-suspend`} className="text-base font-semibold text-navy">
          {t("pos.suspend.title")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("pos.suspend.body")}</p>
        <label htmlFor={`${uid}-suspend-note`} className="mt-3 mb-1 block text-sm font-semibold">
          {t("pos.suspend.note")}
        </label>
        <textarea
          id={`${uid}-suspend-note`}
          rows={2}
          maxLength={300}
          value={suspendNote ?? ""}
          onChange={(e) => setSuspendNote(e.target.value)}
          className="w-full rounded-md border border-line px-3 py-2 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30"
        />
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setSuspendNote(null)}
            className="h-10 rounded-md border border-line px-4 text-sm"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            id="pos-suspend-save"
            disabled={saving}
            onClick={() => void saveCart("suspended", suspendNote ?? "")}
            className="h-10 rounded-md bg-pink-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {t("pos.suspend.save")}
          </button>
        </div>
      </dialog>

      <dialog
        ref={cancelRef}
        aria-labelledby={`${uid}-cancel`}
        onClose={() => setConfirmCancel(false)}
        className="m-auto w-[min(26rem,94vw)] rounded-xl p-5 backdrop:bg-black/50"
      >
        <h2 id={`${uid}-cancel`} className="text-base font-semibold text-navy">
          {t("pos.cancel.title")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("pos.cancel.body")}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmCancel(false)}
            className="h-10 rounded-md border border-line px-4 text-sm"
          >
            {t("pos.cancel.keep")}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmCancel(false);
              setMessage(null);
              change(emptyCart(props.walkIn));
              focusSearch();
            }}
            className="h-10 rounded-md bg-red-700 px-4 text-sm font-semibold text-white"
          >
            {t("pos.cancel.confirm")}
          </button>
        </div>
      </dialog>

      <dialog
        ref={statusRef}
        aria-labelledby={`${uid}-status`}
        onCancel={(e) => e.preventDefault()}
        className="m-auto w-[min(30rem,94vw)] rounded-xl p-5 backdrop:bg-black/50"
      >
        <h2 id={`${uid}-status`} className="text-base font-semibold text-navy">
          {phase.kind === "unknown" ? t("pos.unknown.title") : t("pos.payment.posting")}
        </h2>
        {phase.kind === "unknown" && (
          <>
            <p role="alert" className="mt-2 text-sm text-red-900">
              {t("pos.unknown.body")}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                autoFocus
                onClick={() => pending && void post(pending)}
                className="h-10 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white"
              >
                {t("pos.unknown.check")}
              </button>
            </div>
          </>
        )}
        {phase.kind === "posting" && (
          <p role="status" className="mt-2 text-sm text-muted">
            {t("pos.unknown.checking")}
          </p>
        )}
      </dialog>
    </div>
  );
}
