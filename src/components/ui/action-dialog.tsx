"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import {
  Fields,
  FormError,
  useFields,
  type FieldSpec,
  type FieldValues,
} from "@/components/settings/fields";
import { t } from "@/lib/i18n";

const newKey = () => crypto.randomUUID().replaceAll("-", "");
const TONE = {
  blue: "bg-blue-700 hover:bg-blue-800",
  green: "bg-emerald-700 hover:bg-emerald-800",
  red: "bg-danger hover:bg-red-800",
};

/**
 * A button that asks for a few fields and posts them once: every opened dialog has its own
 * `Idempotency-Key`, so a double click or a retry does the work a single time. The page is drawn
 * again afterwards.
 */
export function ActionDialog(props: {
  label: string;
  /** Names the thing for screen readers, e.g. "Add opening balance: Rahim". */
  name?: string;
  title: string;
  hint?: string;
  submit: string;
  tone?: keyof typeof TONE;
  compact?: boolean;
  endpoint: string;
  fields: FieldSpec[];
  initial: FieldValues;
  /** Sent with the fields. */
  extra?: Record<string, string>;
}) {
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useFields(props.fields, props.initial);
  const [key, setKey] = useState(newKey);
  const tone = TONE[props.tone ?? "blue"];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const saved = await form.save(props.endpoint, "POST", props.extra, { "idempotency-key": key });
    if (!saved) return;
    dialog.current?.close();
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          form.reset(props.initial);
          setKey(newKey());
          dialog.current?.showModal();
        }}
        aria-label={props.name ? `${props.label}: ${props.name}` : undefined}
        className={`${props.compact ? "h-8 px-2.5 text-xs" : "h-10 px-4 text-sm"} rounded-md font-semibold whitespace-nowrap text-white print:hidden ${tone}`}
      >
        {props.label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(34rem,94vw)] rounded-xl p-0 text-left font-normal whitespace-normal backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate className="p-5">
          <h2 id={`${uid}-title`} className="text-base font-semibold text-navy">
            {props.title}
          </h2>
          {props.hint && <p className="mt-1 text-sm text-muted">{props.hint}</p>}
          <div className="mt-4 flex flex-col gap-4">
            <FormError form={form} />
            <Fields form={form} />
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-10 rounded-md border border-line bg-white px-4 text-sm"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={form.busy}
              className={`h-10 rounded-md px-4 text-sm font-semibold text-white disabled:opacity-60 ${tone}`}
            >
              {form.busy ? t("common.saving") : props.submit}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
