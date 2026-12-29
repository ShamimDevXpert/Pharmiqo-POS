"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useRef } from "react";
import { t } from "@/lib/i18n";
import { stayOnList } from "@/lib/list-url";
import { Fields, FormError, useFields, type FieldSpec, type FieldValues } from "./fields";

/** Add or edit one row of a settings list. */
export function RecordDialog(props: {
  /** Edit when given. */
  record?: { id: string; name: string; updatedAt: string };
  title: string;
  /** Text of the add button. */
  addLabel?: string;
  endpoint: string;
  /** The list, for the way back. */
  listHref: string;
  fields: FieldSpec[];
  initial: FieldValues;
}) {
  const { record } = props;
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useFields(props.fields, props.initial);

  function open() {
    form.reset(props.initial);
    dialog.current?.showModal();
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const saved = record
      ? await form.save(`${props.endpoint}/${record.id}`, "PATCH", {
          expectedUpdatedAt: record.updatedAt,
        })
      : await form.save(props.endpoint, "POST");
    if (!saved) return;
    dialog.current?.close();
    router.push(
      record
        ? stayOnList(`${props.listHref}?saved=updated`, window.location)
        : `${props.listHref}?saved=created`,
    );
    router.refresh();
  }

  return (
    <>
      {record ? (
        <button
          type="button"
          onClick={open}
          aria-label={`${t("common.edit")} ${record.name}`}
          className="flex h-8 items-center gap-1 rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white hover:bg-blue-800"
        >
          <Pencil aria-hidden className="size-3.5" />
          {t("common.edit")}
        </button>
      ) : (
        <button
          type="button"
          onClick={open}
          className="flex h-10 items-center gap-1.5 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 print:hidden"
        >
          <Plus aria-hidden className="size-4" />
          {props.addLabel}
        </button>
      )}
      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        className="m-auto w-[min(40rem,94vw)] rounded-xl p-0 text-left font-normal backdrop:bg-black/50"
      >
        <form onSubmit={submit} noValidate>
          <div className="border-b border-line px-5 py-4">
            <h2 id={`${uid}-title`} className="text-lg font-semibold text-navy">
              {props.title}
            </h2>
          </div>
          <div className="flex flex-col gap-4 px-5 py-4">
            <FormError form={form} />
            <Fields form={form} />
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
            <button
              type="submit"
              disabled={form.busy}
              className="h-10 rounded-md bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
            >
              {form.busy ? t("common.saving") : t("common.save")}
            </button>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="h-10 rounded-md border border-line bg-white px-5 text-sm"
            >
              {t("common.close")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
