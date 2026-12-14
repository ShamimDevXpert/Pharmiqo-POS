"use client";

import { DoorClosed, DoorOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { formatTaka, parseTaka } from "@/lib/money";
import { cashDifference, cashState, MAX_REGISTER_CASH } from "@/lib/registers";

type Problem = {
  error?: { code?: string; message?: string; details?: { path: string; message: string }[] };
};
const input =
  "h-10 w-full rounded-md border border-line bg-white px-3 text-sm outline-none focus:border-brand-blue focus:ring-2 focus:ring-brand-blue/30 aria-[invalid=true]:border-danger";
const label = "mb-1 block text-sm font-semibold";

/** Field messages of a 422 answer by field name; the general message otherwise. */
async function problems(res: Response) {
  const body = (await res.json().catch(() => null)) as Problem | null;
  const fields: Record<string, string> = {};
  for (const d of body?.error?.details ?? []) fields[d.path] ??= d.message;
  return {
    fields,
    message:
      res.status === 422 && Object.keys(fields).length
        ? null
        : (body?.error?.message ?? t("users.genericError")),
  };
}

/** D01 §6.5: start the shift with the cash in the drawer. */
export function OpenRegisterForm(props: {
  branches: { id: string; name: string }[];
  defaultBranchId: string;
}) {
  const router = useRouter();
  const uid = useId();
  const [branchId, setBranchId] = useState(props.defaultBranchId);
  const [cash, setCash] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const res = await fetch("/api/v1/registers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ branchId, openingCash: cash, note }),
      });
      if (!res.ok) {
        const p = await problems(res);
        setErrors(p.fields);
        setError(p.message);
        const first = ["openingCash", "branchId", "note"].find((f) => p.fields[f]);
        if (first) document.getElementById(`${uid}-${first}`)?.focus();
        return;
      }
      router.replace("/registers/current?saved=opened");
      router.refresh();
    } catch {
      setError(t("users.genericError"));
    } finally {
      setBusy(false);
    }
  }
  const err = (name: string) =>
    errors[name] && (
      <p id={`${uid}-${name}-err`} className="mt-1 text-xs text-danger">
        {errors[name]}
      </p>
    );
  const invalid = (name: string) => ({
    "aria-invalid": errors[name] ? (true as const) : undefined,
    "aria-describedby": errors[name] ? `${uid}-${name}-err` : undefined,
  });

  return (
    <form onSubmit={submit} noValidate className="grid max-w-xl gap-4">
      <div>
        <label htmlFor={`${uid}-branchId`} className={label}>
          {t("registers.field.location")} <span aria-hidden>*</span>
        </label>
        <select
          id={`${uid}-branchId`}
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          className={input}
          {...invalid("branchId")}
        >
          {props.branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {err("branchId")}
      </div>
      <div>
        <label htmlFor={`${uid}-openingCash`} className={label}>
          {t("registers.field.openingCash")} <span aria-hidden>*</span>
        </label>
        <input
          id={`${uid}-openingCash`}
          inputMode="decimal"
          autoComplete="off"
          maxLength={14}
          required
          value={cash}
          onChange={(e) => setCash(e.target.value)}
          placeholder="0.00"
          className={`${input} max-w-56 text-right tabular-nums`}
          {...invalid("openingCash")}
          aria-describedby={
            errors.openingCash ? `${uid}-openingCash-err` : `${uid}-openingCash-hint`
          }
        />
        {err("openingCash") || (
          <p id={`${uid}-openingCash-hint`} className="mt-1 text-xs text-muted">
            {t("registers.field.openingCashHint")}
          </p>
        )}
      </div>
      <div>
        <label htmlFor={`${uid}-note`} className={label}>
          {t("registers.field.note")}
        </label>
        <input
          id={`${uid}-note`}
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={input}
          {...invalid("note")}
        />
        {err("note")}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div>
        <button
          type="submit"
          disabled={busy}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          <DoorOpen aria-hidden className="size-4" />
          {t("registers.open")}
        </button>
      </div>
    </form>
  );
}

/** S22 Close Register: count the drawer; the difference is shown before it is stored. */
export function CloseRegisterButton(props: {
  id: string;
  /** Poisha the drawer should hold now. */
  expectedCash: number;
  /** Set when closing another user's register. */
  userName?: string;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [counted, setCounted] = useState("");
  const [slips, setSlips] = useState("0");
  const [cheques, setCheques] = useState("0");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  let difference: number | null = null;
  try {
    const p = counted.trim() ? parseTaka(counted.trim()) : null;
    if (p !== null && p >= 0 && p <= MAX_REGISTER_CASH) {
      difference = cashDifference(p, props.expectedCash);
    }
  } catch {
    difference = null;
  }

  const state = difference === null ? null : cashState(difference);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const res = await fetch(`/api/v1/registers/${props.id}/close`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ countedCash: counted, cardSlips: slips, cheques, note }),
      });
      if (!res.ok) {
        const p = await problems(res);
        setErrors(p.fields);
        setError(p.message);
        const first = ["countedCash", "cardSlips", "cheques", "note"].find((f) => p.fields[f]);
        if (first) document.getElementById(`${uid}-${first}`)?.focus();
        return;
      }
      dialog.current?.close();
      router.replace(`/registers/${props.id}?saved=closed`);
      router.refresh();
    } catch {
      setError(t("users.genericError"));
    } finally {
      setBusy(false);
    }
  }
  const field = (
    name: "countedCash" | "cardSlips" | "cheques" | "note",
    value: string,
    set: (v: string) => void,
    extra: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div className={name === "note" || name === "countedCash" ? "sm:col-span-2" : ""}>
      <label htmlFor={`${uid}-${name}`} className={label}>
        {t(
          name === "note" && state === "short"
            ? "registers.field.shortageReason"
            : `registers.field.${name}`,
        )}{" "}
        {(name !== "note" || state === "short") && <span aria-hidden>*</span>}
      </label>
      <input
        id={`${uid}-${name}`}
        autoComplete="off"
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `${uid}-${name}-err` : undefined}
        className={`${input} ${name === "note" ? "" : "text-right tabular-nums"}`}
        {...extra}
      />
      {errors[name] && (
        <p id={`${uid}-${name}-err`} className="mt-1 text-xs text-danger">
          {errors[name]}
        </p>
      )}
    </div>
  );

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setErrors({});
          dialog.current?.showModal();
        }}
        className="flex h-10 items-center gap-1.5 rounded-md bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800"
      >
        <DoorClosed aria-hidden className="size-4" />
        {t("registers.close")}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(32rem,94vw)] rounded-xl p-0 backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate className="p-5 text-left">
          <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
            {t("registers.closeTitle")}
          </h2>
          <p className="mt-1 text-sm text-muted">
            {props.userName
              ? t("registers.closeOther", { name: props.userName })
              : t("registers.closeHint")}
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-slate-50 p-3 text-sm">
            <dt className="text-muted">{t("registers.expected")}</dt>
            <dd data-figure="expected" className="text-right font-semibold tabular-nums">
              {formatTaka(props.expectedCash)}
            </dd>
            <dt className="text-muted">{t("registers.difference")}</dt>
            <dd
              data-figure="difference"
              aria-live="polite"
              className={`text-right font-semibold tabular-nums ${state === "short" ? "text-danger" : state === "over" ? "text-amber-700" : ""}`}
            >
              {difference === null || state === null
                ? "—"
                : state === "exact"
                  ? t("registers.state.exact")
                  : t(`registers.state.${state}`, { amount: formatTaka(Math.abs(difference)) })}
            </dd>
          </dl>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {field("countedCash", counted, setCounted, {
              inputMode: "decimal",
              maxLength: 14,
              placeholder: "0.00",
              required: true,
            })}
            {field("cardSlips", slips, setSlips, { inputMode: "numeric", maxLength: 4 })}
            {field("cheques", cheques, setCheques, { inputMode: "numeric", maxLength: 4 })}
            {field("note", note, setNote, { maxLength: 300, required: state === "short" })}
          </div>
          <p className="mt-3 text-xs text-muted">{t("registers.closeWarning")}</p>
          {error && (
            <p role="alert" className="mt-3 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-10 rounded-md border border-line px-4 text-sm"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-10 rounded-md bg-red-700 px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {t("registers.close")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
