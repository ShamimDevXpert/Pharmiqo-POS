"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { LanguageSwitch } from "@/components/shell/language-switch";
import { SignOutButton } from "@/components/sign-out-button";

export function UserMenu({
  name,
  email,
  roleName,
}: {
  name: string;
  email: string;
  roleName: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t("shell.userMenu")}
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-2 rounded-lg px-1.5 text-navy hover:bg-slate-100 sm:pr-2"
      >
        <span
          aria-hidden
          className="bg-aurora grid size-8 place-items-center rounded-full text-xs font-bold text-white"
        >
          {initials(name)}
        </span>
        <span className="hidden max-w-[10rem] truncate text-sm font-medium md:inline">{name}</span>
        <ChevronDown aria-hidden className="hidden size-4 sm:block" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 rounded-xl border border-line bg-white p-2 text-ink shadow-xl"
        >
          <div className="border-b border-line px-3 pb-3 pt-1">
            <div className="truncate font-semibold">{name}</div>
            <div className="truncate text-xs text-muted">{email}</div>
            <div className="mt-1 inline-block rounded bg-workspace px-2 py-0.5 text-xs font-medium text-navy-700">
              {roleName}
            </div>
          </div>
          <LanguageSwitch
            role="menuitem"
            className="mt-1 flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-workspace md:hidden"
          />
          <SignOutButton
            className="mt-1 w-full rounded-md px-3 py-2 text-left text-sm hover:bg-workspace"
            role="menuitem"
          />
        </div>
      )}
    </div>
  );
}

/** "Owner Demo" → "OD"; one letter for a one-word name. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")
  ).toUpperCase();
}
