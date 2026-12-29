"use client";

import { Calculator as CalculatorIcon, Delete } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { calculate } from "@/lib/calculator";
import { t } from "@/lib/i18n";

const KEYS = "7 8 9 ÷ 4 5 6 × 1 2 3 − 0 . % +".split(" ");

/** A calculator in the header. It only calculates; it never fills in a form. */
export function Calculator() {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const change = (v: string) => {
    setText(v);
    setFailed(false);
  };
  function equals() {
    if (!text.trim()) return;
    const v = calculate(text);
    if (v === null) setFailed(true);
    else change(String(v));
  }

  const key = "h-10 rounded-lg border border-line text-sm font-semibold hover:bg-slate-100";
  return (
    <div ref={box} className="relative hidden sm:block">
      <button
        ref={button}
        type="button"
        aria-label={t("shell.calculator")}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="grid size-10 place-items-center rounded-lg text-navy-700 hover:bg-slate-100"
      >
        <CalculatorIcon aria-hidden className="size-5" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t("shell.calculator")}
          className="absolute right-0 mt-2 w-64 rounded-xl border border-line bg-white p-3 text-ink shadow-xl"
        >
          <input
            ref={input}
            aria-label={t("shell.calculator.expression")}
            aria-invalid={failed || undefined}
            aria-describedby={failed ? `${uid}-err` : undefined}
            value={text}
            inputMode="decimal"
            autoComplete="off"
            maxLength={200}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "=") return;
              e.preventDefault();
              equals();
            }}
            className="tabular h-12 w-full rounded-lg border border-line px-3 text-right text-lg font-semibold aria-[invalid=true]:border-danger"
          />
          {failed && (
            <p id={`${uid}-err`} role="alert" className="mt-1 text-xs text-danger">
              {t("shell.calculator.error")}
            </p>
          )}
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            <button type="button" className={`${key} col-span-2`} onClick={() => change("")}>
              {t("shell.calculator.clear")}
            </button>
            <button
              type="button"
              aria-label={t("shell.calculator.back")}
              className={`${key} col-span-2 grid place-items-center`}
              onClick={() => change(text.slice(0, -1))}
            >
              <Delete aria-hidden className="size-4" />
            </button>
            {KEYS.map((k) => (
              <button key={k} type="button" className={key} onClick={() => change(text + k)}>
                {k}
              </button>
            ))}
            <button
              type="button"
              aria-label={t("shell.calculator.equals")}
              onClick={equals}
              className="col-span-4 h-10 rounded-lg bg-blue-700 text-sm font-semibold text-white hover:bg-blue-800"
            >
              =
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
