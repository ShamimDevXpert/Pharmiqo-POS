"use client";

import type { CustomFieldKey, CustomFields, NamedField } from "@/lib/custom-fields";

/** Inputs of the business's own fields (D103), in the look of the form around them. */
export function ExtraInputs(props: {
  fields: NamedField[];
  values: CustomFields;
  onChange: (key: CustomFieldKey, value: string) => void;
  idOf: (path: string) => string;
  errorOf: (path: string) => string | undefined;
  inputClass: string;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {props.fields.map((f) => {
        const path = `customFields.${f.key}`;
        const id = props.idOf(path);
        const error = props.errorOf(path);
        return (
          <div key={f.key}>
            <label htmlFor={id} className="mb-1 block text-sm font-semibold text-ink">
              {f.label}
            </label>
            <input
              id={id}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-err` : undefined}
              value={props.values[f.key] ?? ""}
              maxLength={200}
              autoComplete="off"
              onChange={(e) => props.onChange(f.key, e.target.value)}
              className={props.inputClass}
            />
            {error && (
              <p id={`${id}-err`} className="mt-1 text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
