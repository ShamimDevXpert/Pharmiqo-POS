/** Extra fields of a contact or a product (D103). A field is used once Settings gives it a name. */
export const CUSTOM_FIELD_KEYS = ["c1", "c2", "c3", "c4"] as const;
export type CustomFieldKey = (typeof CUSTOM_FIELD_KEYS)[number];
export const CUSTOM_FIELD_OWNERS = ["contact", "product"] as const;
export type CustomFieldOwner = (typeof CUSTOM_FIELD_OWNERS)[number];

/** The names given in Settings, per kind of record. */
export type FieldLabels = Partial<
  Record<CustomFieldOwner, Partial<Record<CustomFieldKey, string>>>
>;
/** The values on one record. */
export type CustomFields = Partial<Record<CustomFieldKey, string>>;

export type NamedField = { key: CustomFieldKey; label: string };

/** The fields in use for one kind of record, in their fixed order. */
export function namedFields(labels: FieldLabels, owner: CustomFieldOwner): NamedField[] {
  return CUSTOM_FIELD_KEYS.flatMap((key) => {
    const label = labels[owner]?.[key];
    return label ? [{ key, label }] : [];
  });
}

/**
 * The values to store: what was entered in the fields in use, and what a field that has lost its
 * name already held (naming it again brings the values back). Blank clears a field.
 */
export function mergeCustomFields(
  current: CustomFields,
  entered: CustomFields | undefined,
  fields: NamedField[],
): CustomFields {
  const out: CustomFields = { ...current };
  if (!entered) return out;
  for (const { key } of fields) {
    if (!(key in entered)) continue;
    const v = entered[key]?.trim();
    if (v) out[key] = v;
    else delete out[key];
  }
  return out;
}

export const sameCustomFields = (a: CustomFields, b: CustomFields) =>
  CUSTOM_FIELD_KEYS.every((k) => (a[k] ?? "") === (b[k] ?? ""));
