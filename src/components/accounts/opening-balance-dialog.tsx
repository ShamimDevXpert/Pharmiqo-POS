"use client";

import { ActionDialog } from "@/components/ui/action-dialog";
import type { OpeningSide } from "@/lib/accounts";
import { t } from "@/lib/i18n";

type Option = { value: string; label: string };

/** D110: enter an opening balance, for a contact that is given or picked. */
export function OpeningBalanceDialog(props: {
  side: OpeningSide;
  label: string;
  contact?: { id: string; name: string };
  contacts?: Option[];
  branches: Option[];
  branchId: string;
  /** DD-MM-YYYY. */
  today: string;
}) {
  const { side, contact } = props;
  return (
    <ActionDialog
      label={props.label}
      name={contact?.name}
      title={contact ? t("openings.dialog.for", { name: contact.name }) : t(`openings.add.${side}`)}
      hint={t(`openings.dialog.hint.${side}`)}
      submit={t("common.save")}
      endpoint="/api/v1/accounts/opening-balances"
      extra={{ side, ...(contact ? { contactId: contact.id } : {}) }}
      fields={[
        ...(contact
          ? []
          : [
              {
                key: "contactId",
                label: t(
                  side === "customer_due" ? "accounts.col.customer" : "accounts.col.supplier",
                ),
                type: "select" as const,
                required: true,
                wide: true,
                options: [{ value: "", label: t("openings.choose") }, ...(props.contacts ?? [])],
              },
            ]),
        {
          key: "amount",
          label: t("payments.field.amount"),
          required: true,
          inputMode: "decimal",
          max: 14,
        },
        {
          key: "balanceDate",
          label: t("openings.field.date"),
          required: true,
          inputMode: "numeric",
          max: 10,
          placeholder: "DD-MM-YYYY",
        },
        {
          key: "branchId",
          label: t("purchases.filter.location"),
          type: "select",
          required: true,
          options: props.branches,
        },
        { key: "note", label: t("payments.field.note"), max: 300 },
      ]}
      initial={{
        contactId: "",
        amount: "",
        balanceDate: props.today,
        branchId: props.branchId || (props.branches[0]?.value ?? ""),
        note: "",
      }}
    />
  );
}
