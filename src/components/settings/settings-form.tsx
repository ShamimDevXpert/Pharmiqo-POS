"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { t } from "@/lib/i18n";
import { Fields, FormError, useFields, type FieldSpec, type FieldValues } from "./fields";

/** A settings page that is one form: cards of fields and one Save button. */
export function SettingsForm(props: {
  endpoint: string;
  updatedAt: string;
  sections: { title: string; intro?: string; fields: FieldSpec[] }[];
  initial: FieldValues;
}) {
  const router = useRouter();
  const form = useFields(
    props.sections.flatMap((s) => s.fields),
    props.initial,
  );
  // The server page re-renders with the new time after a save, but this state is newer.
  const [updatedAt, setUpdatedAt] = useState(props.updatedAt);
  const [saved, setSaved] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaved(false);
    const out = await form.save(props.endpoint, "PATCH", { expectedUpdatedAt: updatedAt });
    if (!out) return;
    if (typeof out.updatedAt === "string") setUpdatedAt(out.updatedAt);
    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      {props.sections.map((s) => (
        <section
          key={s.title}
          className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6"
        >
          <h2 className="text-base font-semibold text-navy">{s.title}</h2>
          {s.intro && <p className="mt-1 text-sm text-muted">{s.intro}</p>}
          <div className="mt-4">
            <Fields form={form} only={s.fields.map((f) => f.key)} />
          </div>
        </section>
      ))}
      <FormError form={form} />
      <div className="flex items-center justify-end gap-3">
        <p role="status" className="text-sm font-medium text-emerald-800">
          {saved ? t("settings.saved") : ""}
        </p>
        <button
          type="submit"
          disabled={form.busy}
          className="h-10 rounded-md bg-blue-700 px-6 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
        >
          {form.busy ? t("common.saving") : t("common.save")}
        </button>
      </div>
    </form>
  );
}
