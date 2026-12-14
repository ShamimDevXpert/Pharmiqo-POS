"use client";

import { Store } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { t } from "@/lib/i18n";

export type BranchOption = { id: string; code: string; name: string };

export function BranchSwitcher({
  branches,
  currentBranchId,
}: {
  branches: BranchOption[];
  currentBranchId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (branches.length === 0) {
    return (
      <span className="rounded-md bg-navy-800 px-3 py-2 text-xs text-amber-200">
        {t("shell.branch.none")}
      </span>
    );
  }
  if (branches.length === 1) {
    const only = branches[0]!;
    return (
      <span
        className="flex items-center gap-2 rounded-md bg-navy-800 px-3 py-2 text-sm"
        title={t("shell.branch")}
      >
        <Store aria-hidden className="size-4" />
        <span className="max-w-[10rem] truncate">{only.name}</span>
      </span>
    );
  }

  async function onChange(branchId: string) {
    setError(null);
    const res = await fetch("/api/v1/me/branch", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ branchId }),
    }).catch(() => null);
    if (!res?.ok) {
      setError(t("shell.branch.switchFailed"));
      return;
    }
    startTransition(() => router.refresh());
  }

  return (
    <div className="flex flex-col">
      <label className="flex items-center gap-2 rounded-md bg-navy-800 px-2 py-1 text-sm">
        <Store aria-hidden className="size-4 shrink-0" />
        <span className="sr-only">{t("shell.branch")}</span>
        <select
          value={currentBranchId ?? ""}
          disabled={pending}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 max-w-[7.5rem] truncate bg-transparent text-white outline-none sm:max-w-[14rem] [&>option]:text-ink"
        >
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <span
          role="alert"
          className="absolute top-16 right-4 rounded-md bg-red-50 px-3 py-2 text-sm text-danger shadow"
        >
          {error}
        </span>
      )}
    </div>
  );
}
