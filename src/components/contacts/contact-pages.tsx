import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ContactForm, type ContactFormValues } from "@/components/contacts/contact-form";
import { Forbidden } from "@/components/forbidden";
import { addedOn, payTermText } from "@/lib/contacts";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import type { ContactSide } from "@/lib/validation/contacts";
import type { StaffContext } from "@/server/auth/context";
import { requireStaff } from "@/server/auth/page-guard";
import { customerGroupOptions, getContact, type Contact } from "@/server/domain/contacts";
import { DomainError } from "@/server/domain/errors";

const BASE: Record<ContactSide, string> = { supplier: "/suppliers", customer: "/customers" };
const LIST_TITLE: Record<ContactSide, MessageKey> = {
  supplier: "contacts.suppliers.title",
  customer: "contacts.customers.title",
};

function allowedTypes(ctx: StaffContext): ContactFormValues["type"][] {
  const s = ctx.permissions.has("suppliers.manage");
  const c = ctx.permissions.has("customers.manage");
  return [
    ...(s ? ["supplier" as const] : []),
    ...(c ? ["customer" as const] : []),
    ...(s && c ? ["both" as const] : []),
  ];
}

const canManage = (ctx: StaffContext, type: Contact["type"]) =>
  (type === "customer" || ctx.permissions.has("suppliers.manage")) &&
  (type === "supplier" || ctx.permissions.has("customers.manage"));

/** Loads a contact that belongs to this list (a "both" contact belongs to both). */
async function loadForSide(ctx: StaffContext, side: ContactSide, id: string): Promise<Contact> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  try {
    const c = await getContact(ctx, id);
    if (c.type !== side && c.type !== "both") notFound();
    return c;
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
}

function Back({ side, id }: { side: ContactSide; id?: string }) {
  return (
    <Link
      href={id ? `${BASE[side]}/${id}` : BASE[side]}
      className="inline-flex w-fit items-center gap-1 text-sm text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {id ? t("contacts.viewTitle") : t(LIST_TITLE[side])}
    </Link>
  );
}

export async function NewContactPage({ side }: { side: ContactSide }) {
  const ctx = await requireStaff();
  const types = allowedTypes(ctx);
  if (!types.includes(side)) return <Forbidden />;
  const groups = ctx.permissions.has("customers.manage") ? await customerGroupOptions(ctx) : [];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back side={side} />
      <h1 className="text-2xl font-semibold text-navy">{t("contacts.addTitle")}</h1>
      <ContactForm
        mode="create"
        side={side}
        allowedTypes={types}
        groups={groups}
        initial={{
          type: side,
          kind: side === "supplier" ? "business" : "individual",
          code: "",
          prefix: "",
          firstName: "",
          middleName: "",
          lastName: "",
          businessName: "",
          mobile: "",
          alternateNumber: "",
          email: "",
          taxNumber: "",
          address: "",
          payTermValue: "",
          payTermUnit: "",
          creditLimit: "",
          customerGroupId: "",
        }}
      />
    </div>
  );
}

export async function EditContactPage({ side, id }: { side: ContactSide; id: string }) {
  const ctx = await requireStaff();
  const c = await loadForSide(ctx, side, id);
  if (!canManage(ctx, c.type) || c.isDefault) return <Forbidden />;
  const groups = await customerGroupOptions(ctx);
  // The current type stays selectable even if the user could not create it from scratch.
  const types = allowedTypes(ctx);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back side={side} id={id} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("contacts.editTitle")}: {c.displayName}
      </h1>
      <ContactForm
        mode="edit"
        side={side}
        id={c.id}
        expectedUpdatedAt={c.updatedAt}
        allowedTypes={types.includes(c.type) ? types : [c.type, ...types]}
        groups={groups}
        initial={{
          type: c.type,
          kind: c.kind,
          code: c.code,
          prefix: c.prefix ?? "",
          firstName: c.firstName ?? "",
          middleName: c.middleName ?? "",
          lastName: c.lastName ?? "",
          businessName: c.businessName ?? "",
          mobile: c.mobile ?? "",
          alternateNumber: c.alternateNumber ?? "",
          email: c.email ?? "",
          taxNumber: c.taxNumber ?? "",
          address: c.address ?? "",
          payTermValue: c.payTermValue === null ? "" : String(c.payTermValue),
          payTermUnit: c.payTermUnit ?? "",
          creditLimit: c.creditLimit === null ? "" : formatTaka(c.creditLimit, { symbol: false }),
          customerGroupId: c.customerGroupId ?? "",
        }}
      />
    </div>
  );
}

export async function ViewContactPage(props: { side: ContactSide; id: string; saved?: string }) {
  const { side } = props;
  const ctx = await requireStaff();
  const c = await loadForSide(ctx, side, props.id);
  const typeKey: Record<Contact["type"], MessageKey> = {
    supplier: "contacts.type.supplier",
    customer: "contacts.type.customer",
    both: "contacts.type.both",
  };
  const rows: [MessageKey, React.ReactNode][] = [
    ["contacts.col.code", c.code],
    ["contacts.field.type", t(typeKey[c.type])],
    [
      "contacts.field.kind",
      t(c.kind === "business" ? "contacts.kind.business" : "contacts.kind.individual"),
    ],
    ["contacts.field.businessName", c.businessName],
    ["contacts.col.name", c.name],
    ["contacts.field.mobile", c.mobile],
    ["contacts.field.alternateNumber", c.alternateNumber],
    ["contacts.field.email", c.email],
    ["contacts.field.taxNumber", c.taxNumber],
    ["contacts.field.address", c.address],
    ["contacts.field.payTerm", payTermText(c.payTermValue, c.payTermUnit)],
    ...(c.type !== "supplier"
      ? ([
          [
            "contacts.field.creditLimit",
            c.creditLimit === null ? t("contacts.noLimit") : formatTaka(c.creditLimit),
          ],
          ["contacts.field.group", c.customerGroupName ?? t("contacts.group.none")],
        ] as [MessageKey, React.ReactNode][])
      : []),
    [
      "contacts.col.status",
      c.isActive ? t("contacts.status.active") : t("contacts.status.inactive"),
    ],
    ["contacts.col.added", addedOn(c.createdAt)],
  ];
  const notice =
    props.saved === "created"
      ? t("contacts.created")
      : props.saved === "updated"
        ? t("contacts.saved")
        : null;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Back side={side} />
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">{c.displayName}</h1>
        {canManage(ctx, c.type) && !c.isDefault && (
          <Link
            href={`${BASE[side]}/${c.id}/edit`}
            className="h-10 rounded-md bg-blue-700 px-4 text-sm leading-10 font-semibold text-white hover:bg-blue-800 print:hidden"
          >
            {t("common.edit")}
          </Link>
        )}
      </div>
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <h2 className="sr-only">{t("contacts.viewTitle")}</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {rows.map(([k, val]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{t(k)}</dt>
              <dd className="mt-0.5 text-sm break-words text-ink">{val || "—"}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
