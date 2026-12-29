import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import {
  addLinkCls,
  AdjustmentBadge,
  BackTo,
  dayAndName,
  DocumentView,
  noteCls,
  plainLinkCls,
} from "@/components/stock/document-parts";
import type { ListColumn } from "@/components/stock/list-parts";
import { StockDocumentForm } from "@/components/stock/stock-document-form";
import { ActionDialog } from "@/components/ui/action-dialog";
import {
  BadDates,
  DataTable,
  FilterForm,
  flatten,
  linkCls,
  ListTotals,
  PageTitle,
  smallLink,
  type SearchParams,
} from "@/components/ui/data-list";
import { formatDisplayDate } from "@/lib/dates";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import {
  ADJUSTMENT_DIRECTIONS,
  ADJUSTMENT_REASONS,
  ADJUSTMENT_STATUSES,
} from "@/lib/stock-documents";
import { AdjustmentListQuery } from "@/lib/validation/stock-documents";
import type { StaffContext } from "@/server/auth/context";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import {
  canApproveAdjustments,
  canCreateAdjustments,
  canViewAdjustments,
  getAdjustment,
  listAdjustments,
} from "@/server/domain/stock-adjustments";
import { lotsAt } from "@/server/domain/stock-lots";
import { idOr404 } from "@/server/http/ids";

const PATH = "/stock-adjustments";
const COLUMNS: (ListColumn<AdjustmentListQuery["sort"]> & { costOnly?: boolean })[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "stockDoc.col.reference", sort: "reference" },
  { key: "location", labelKey: "purchases.col.location", sort: "location" },
  { key: "direction", labelKey: "adjustments.field.direction", sort: null },
  { key: "reason", labelKey: "held.field.reason", sort: null },
  { key: "status", labelKey: "stockView.col.status", sort: "status" },
  { key: "units", labelKey: "stockDoc.col.units", sort: "units", right: true },
  { key: "value", labelKey: "stockDoc.col.value", sort: null, right: true, costOnly: true },
  { key: "by", labelKey: "sellReturns.col.by", sort: null },
];
const sign = (direction: string) => (direction === "increase" ? "+" : "−");

export async function AdjustmentsPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaff();
  if (!canViewAdjustments(ctx)) return <Forbidden />;
  const parsed = AdjustmentListQuery.safeParse(flatten(await props.searchParams));
  const defaults = AdjustmentListQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const data = await listAdjustments(ctx, q);
  const all = { value: "all", label: t("contacts.filter.all") };
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("nav.stockAdjustments")} intro={t("adjustments.intro")}>
        {canCreateAdjustments(ctx) && (
          <Link href={`${PATH}/new`} className={addLinkCls}>
            {t("adjustments.add")}
          </Link>
        )}
      </PageTitle>
      {badDates && <BadDates />}
      <FilterForm
        id="adjustment-filters"
        action={PATH}
        carry={{ q: q.q, pageSize: q.pageSize }}
        filters={[
          {
            name: "branch",
            label: t("purchases.filter.location"),
            value: q.branch,
            options: [
              { value: "", label: t("contacts.filter.all") },
              ...ctx.branches.map((b) => ({ value: b.id, label: b.name })),
            ],
          },
          {
            name: "status",
            label: t("stockView.col.status"),
            value: q.status,
            options: [
              all,
              ...ADJUSTMENT_STATUSES.map((s) => ({
                value: s,
                label: t(`adjustments.status.${s}`),
              })),
            ],
          },
          {
            name: "direction",
            label: t("adjustments.field.direction"),
            value: q.direction,
            options: [
              all,
              ...ADJUSTMENT_DIRECTIONS.map((s) => ({
                value: s,
                label: t(`adjustments.direction.${s}`),
              })),
            ],
          },
          {
            name: "reason",
            label: t("held.field.reason"),
            value: q.reason,
            options: [
              all,
              ...ADJUSTMENT_REASONS.map((s) => ({
                value: s,
                label: t(`adjustments.reason.${s}`),
              })),
            ],
          },
          { name: "from", label: t("purchases.filter.from"), value: q.from },
          { name: "to", label: t("purchases.filter.to"), value: q.to },
        ]}
      />
      <DataTable
        id="adjustments-table"
        path={PATH}
        exportPath="/api/v1/stock-adjustments/export"
        q={q}
        defaults={defaults}
        filterKeys={["branch", "status", "direction", "reason", "from", "to"]}
        columns={COLUMNS.filter((c) => data.costVisible || !c.costOnly)}
        hasActions
        total={data.total}
        empty={t("adjustments.empty")}
        rows={data.items.map((r) => ({
          id: r.id,
          cells: [
            <span key="d" className="whitespace-nowrap tabular-nums">
              {formatDisplayDate(r.businessDate)}
            </span>,
            <Link key="r" href={`${PATH}/${r.id}`} className={`whitespace-nowrap ${linkCls}`}>
              {r.refNo}
            </Link>,
            r.branchName,
            t(`adjustments.direction.${r.direction}`),
            <span key="w">
              {t(`adjustments.reason.${r.reason}`)}
              {r.note && <span className="block text-xs text-muted">{r.note}</span>}
            </span>,
            <AdjustmentBadge key="s" status={r.status} />,
            `${sign(r.direction)}${r.units}`,
            ...(r.value === null ? [] : [formatTaka(r.value)]),
            r.createdByName,
          ],
          actions: (
            <Link
              href={`${PATH}/${r.id}`}
              aria-label={`${t("common.view")} ${r.refNo}`}
              className={smallLink}
            >
              {t("common.view")}
            </Link>
          ),
        }))}
        footer={
          data.total > 0 && (
            <ListTotals
              items={[
                {
                  key: "waiting",
                  label: t("adjustments.sum.waiting"),
                  value: String(data.waiting),
                },
                ...(data.added === null || data.removed === null
                  ? []
                  : [
                      {
                        key: "added",
                        label: t("adjustments.sum.added"),
                        value: formatTaka(data.added),
                      },
                      {
                        key: "removed",
                        label: t("adjustments.sum.removed"),
                        value: formatTaka(data.removed),
                      },
                    ]),
              ]}
            />
          )
        }
      />
    </div>
  );
}

const back = () => ({ href: PATH, label: t("nav.stockAdjustments") });

export async function AddAdjustmentPage() {
  const ctx = await requireStaff();
  if (!canCreateAdjustments(ctx)) return <Forbidden />;
  const at = (ctx.currentBranch ?? ctx.branches[0])?.id ?? "";
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo {...back()} />
      <h1 className="text-2xl font-semibold text-navy">{t("adjustments.add")}</h1>
      {at ? (
        <StockDocumentForm
          kind="adjustment"
          appliesAtOnce={canApproveAdjustments(ctx)}
          branches={ctx.branches.map(({ id, name }) => ({ id, name }))}
          branchId={at}
          direction="decrease"
          reason=""
          note=""
          lines={[]}
        />
      ) : (
        <p className={noteCls}>{t("purchases.noBranch")}</p>
      )}
    </div>
  );
}

async function load(ctx: StaffContext, id: string) {
  try {
    return await getAdjustment(ctx, idOr404(id, "Stock adjustment not found."));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
}

export async function EditAdjustmentPage({ id }: { id: string }) {
  const ctx = await requireStaff();
  if (!canCreateAdjustments(ctx)) return <Forbidden />;
  const a = await load(ctx, id);
  if (!a.can.edit) return <ViewAdjustmentPage id={id} />;
  const lots = await lotsAt(
    ctx,
    a.branchId,
    a.lines.map((l) => l.batchId),
  );
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo href={`${PATH}/${id}`} label={a.refNo} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("adjustments.edit")} {a.refNo}
      </h1>
      <StockDocumentForm
        kind="adjustment"
        edit={{ id, version: a.version }}
        appliesAtOnce={false}
        branches={[{ id: a.branchId, name: a.branchName }]}
        branchId={a.branchId}
        direction={a.direction}
        reason={a.reason}
        note={a.note ?? ""}
        lines={a.lines.flatMap((l) => {
          const lot = lots.find((x) => x.batchId === l.batchId);
          return lot ? [{ lot, quantity: String(l.quantity) }] : [];
        })}
      />
    </div>
  );
}

export async function ViewAdjustmentPage({ id, saved }: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canViewAdjustments(ctx)) return <Forbidden />;
  const a = await load(ctx, id);
  const notices: Record<string, MessageKey> = {
    pending: "adjustments.saved.pending",
    applied: "adjustments.saved.applied",
  };
  // The address keeps `saved` after a later step, so it only speaks while it is still true.
  const notice =
    saved === "updated" && a.status === "pending"
      ? ("stockDoc.saved" as const)
      : saved === a.status
        ? notices[saved]
        : undefined;
  const pending = a.status === "pending";
  const units = a.lines.reduce((n, l) => n + l.quantity, 0);
  const decide = (
    decision: "approve" | "reject" | "withdraw",
    tone: "green" | "red",
    noteLabel: MessageKey | null,
  ) => (
    <ActionDialog
      tone={tone}
      label={t(`adjustments.${decision}`)}
      title={`${t(`adjustments.${decision}`)}: ${a.refNo}`}
      hint={t(`adjustments.${decision}.hint`)}
      submit={t(`adjustments.${decision}`)}
      endpoint={`/api/v1/stock-adjustments/${id}/decide`}
      extra={{ version: String(a.version), decision }}
      fields={
        noteLabel
          ? [
              {
                key: "note",
                label: t(noteLabel),
                required: decision === "reject",
                max: 300,
                wide: true,
              },
            ]
          : []
      }
      initial={noteLabel ? { note: "" } : {}}
    />
  );
  return (
    <DocumentView
      business={ctx.organization.name}
      kind={t("adjustments.one")}
      refNo={a.refNo}
      back={back()}
      notice={notice ? t(notice) : null}
      badge={<AdjustmentBadge status={a.status} />}
      actions={
        <>
          {a.can.edit && (
            <Link href={`${PATH}/${id}/edit`} className={plainLinkCls}>
              {t("common.edit")}
            </Link>
          )}
          {a.can.withdraw && decide("withdraw", "red", null)}
          {a.can.decide && decide("reject", "red", "held.field.reason")}
          {a.can.decide && decide("approve", "green", "stockDoc.note")}
        </>
      }
      facts={[
        ["purchases.col.location", a.branchName],
        ["adjustments.field.direction", t(`adjustments.direction.${a.direction}`)],
        ["held.field.reason", t(`adjustments.reason.${a.reason}`)],
        ["stockDoc.note", a.note],
        ["transfers.fact.added", dayAndName(a.businessDate, a.createdByName)],
        ["adjustments.fact.decided", dayAndName(a.decidedOn, a.decidedByName)],
        ...(a.decisionNote
          ? ([["adjustments.fact.decisionNote", a.decisionNote]] as [MessageKey, React.ReactNode][])
          : []),
      ]}
      columns={[
        ...(pending ? [{ labelKey: "adjustments.col.inStock" as const, right: true }] : []),
        { labelKey: "stockDoc.col.units", right: true },
        ...(a.costVisible ? [{ labelKey: "stockDoc.col.value" as const, right: true }] : []),
      ]}
      rows={a.lines.map((l) => ({
        ...l,
        cells: [
          ...(pending ? [`${l.inStock} ${l.unitName}`] : []),
          `${sign(a.direction)}${l.quantity} ${l.unitName}`,
          ...(l.unitCost === null ? [] : [formatTaka(l.quantity * l.unitCost)]),
        ],
      }))}
      footer={
        <ListTotals
          items={[
            {
              key: "units",
              label: t("stockDoc.col.units"),
              value: `${sign(a.direction)}${units}`,
            },
            ...(a.costVisible
              ? [
                  {
                    key: "value",
                    label: t("stockDoc.col.value"),
                    value: formatTaka(
                      a.lines.reduce((n, l) => n + l.quantity * (l.unitCost ?? 0), 0),
                    ),
                  },
                ]
              : []),
          ]}
        />
      }
    />
  );
}
