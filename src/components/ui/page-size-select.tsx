"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { t } from "@/lib/i18n";
import { PAGE_SIZES } from "@/lib/validation/users";

export function PageSizeSelect({ value }: { value: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <label className="flex items-center gap-2 text-sm">
      {t("common.show")}
      <select
        value={value}
        onChange={(e) => {
          const next = new URLSearchParams(params);
          next.set("pageSize", e.target.value);
          next.delete("page");
          router.push(`${pathname}?${next.toString()}`);
        }}
        className="h-9 rounded-md border border-line bg-white px-2"
      >
        {PAGE_SIZES.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      {t("common.entries")}
    </label>
  );
}
