import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import {
  addLinkCls,
  BackTo,
  dayAndName,
  DocumentView,
  noteCls,
  plainLinkCls,
  TransferBadge,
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
import { TRANSFER_STATUSES } from "@/lib/stock-documents";
import { TransferListQuery } from "@/lib/validation/stock-documents";
import type { StaffContext } from "@/server/auth/context";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import { lotsAt } from "@/server/domain/stock-lots";
import {
  canCreateTransfers,
  canViewTransfers,
  getTransfer,
  listTransfers,
  transferTargets,
} from "@/server/domain/stock-transfers";
import { idOr404 } from "@/server/http/ids";

const PATH = "/stock-transfers";
const COLUMNS: (ListColumn<TransferListQuery["sort"]> & { costOnly?: boolean })[] = [
  { key: "date", labelKey: "purchases.col.date", sort: "date" },
  { key: "reference", labelKey: "stockDoc.col.reference", sort: "reference" },
  { key: "source", labelKey: "transfers.field.from", sort: "source" },
  { key: "target", labelKey: "transfers.field.to", sort: "target" },
  { key: "status", labelKey: "stockView.col.status", sort: "status" },
  { key: "items", labelKey: "stockDoc.medicines", sort: null, right: true },
  { key: "units", labelKey: "stockDoc.col.units", sort: "units", right: true },
  { key: "missing", labelKey: "transfers.col.missing", sort: null, right: true },
  { key: "value", labelKey: "stockDoc.col.value", sort: null, right: true, costOnly: true },
  { key: "by", labelKey: "sellReturns.col.by", sort: null },
];

/** Every stock transfer from or to a location the user works in. */
export async function TransfersPage(props: { searchParams: SearchParams }) {
  const ctx = await requireStaff();
  if (!canViewTransfers(ctx)) return <Forbidden />;
  const parsed = TransferListQuery.safeParse(flatten(await props.searchParams));
  const defaults = TransferListQuery.parse({});
  const q = parsed.success ? parsed.data : defaults;
  const badDates =
    !parsed.success && parsed.error.issues.some((i) => i.path[0] === "from" || i.path[0] === "to");
  const data = await listTransfers(ctx, q);
  const shown = <T extends { costOnly?: boolean }>(c: T) => data.costVisible || !c.costOnly;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageTitle title={t("nav.stockTransfers")} intro={t("transfers.intro")}>
        {canCreateTransfers(ctx) && (
          <Link href={`${PATH}/new`} className={addLinkCls}>
            {t("transfers.add")}
          </Link>
        )}
      </PageTitle>
      {badDates && <BadDates />}
      <FilterForm
        id="transfer-filters"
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
              { value: "all", label: t("contacts.filter.all") },
              ...TRANSFER_STATUSES.map((s) => ({ value: s, label: t(`transfers.status.${s}`) })),
            ],
          },
          { name: "from", label: t("purchases.filter.from"), value: q.from },
          { name: "to", label: t("purchases.filter.to"), value: q.to },
        ]}
      />
      <DataTable
        id="transfers-table"
        path={PATH}
        exportPath="/api/v1/stock-transfers/export"
        q={q}
        defaults={defaults}
        filterKeys={["branch", "status", "from", "to"]}
        columns={COLUMNS.filter(shown)}
        hasActions
        total={data.total}
        empty={t("transfers.empty")}
        rows={data.items.map((r) => ({
          id: r.id,
          cells: [
            <span key="d" className="whitespace-nowrap tabular-nums">
              {formatDisplayDate(r.businessDate)}
            </span>,
            <Link key="r" href={`${PATH}/${r.id}`} className={`whitespace-nowrap ${linkCls}`}>
              {r.refNo}
            </Link>,
            r.fromName,
            r.toName,
            <TransferBadge key="s" status={r.status} />,
            r.items,
            r.units,
            r.missing ? (
              <span key="m" className="font-semibold text-danger">
                {r.missing}
              </span>
            ) : (
              "—"
            ),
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
                  key: "onTheWay",
                  label: t("transfers.sum.onTheWay"),
                  value: String(data.unitsOnTheWay),
                },
              ]}
            />
          )
        }
      />
    </div>
  );
}

const back = () => ({ href: PATH, label: t("nav.stockTransfers") });

export async function AddTransferPage() {
  const ctx = await requireStaff();
  if (!canCreateTransfers(ctx)) return <Forbidden />;
  const targets = await transferTargets(ctx);
  const from = (ctx.currentBranch ?? ctx.branches[0])?.id ?? "";
  const others = targets.filter((b) => b.id !== from);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo {...back()} />
      <h1 className="text-2xl font-semibold text-navy">{t("transfers.add")}</h1>
      {!from ? (
        <p className={noteCls}>{t("purchases.noBranch")}</p>
      ) : targets.length < 2 ? (
        <p className={noteCls}>{t("transfers.oneLocation")}</p>
      ) : (
        <StockDocumentForm
          kind="transfer"
          branches={ctx.branches.map(({ id, name }) => ({ id, name }))}
          targets={targets}
          branchId={from}
          toBranchId={others.length === 1 ? others[0]!.id : ""}
          note=""
          lines={[]}
        />
      )}
    </div>
  );
}

async function load(ctx: StaffContext, id: string) {
  try {
    return await getTransfer(ctx, idOr404(id, "Stock transfer not found."));
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
}

export async function EditTransferPage({ id }: { id: string }) {
  const ctx = await requireStaff();
  if (!canCreateTransfers(ctx)) return <Forbidden />;
  const s = await load(ctx, id);
  // Once it is sent, or for someone at the other end, there is nothing to edit: show it instead.
  if (!s.can.edit) return <ViewTransferPage id={id} />;
  const [targets, lots] = await Promise.all([
    transferTargets(ctx),
    lotsAt(
      ctx,
      s.fromBranchId,
      s.lines.map((l) => l.batchId),
    ),
  ]);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <BackTo href={`${PATH}/${id}`} label={s.refNo} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("transfers.edit")} {s.refNo}
      </h1>
      <StockDocumentForm
        kind="transfer"
        edit={{ id, version: s.version }}
        branches={[{ id: s.fromBranchId, name: s.fromName }]}
        targets={targets}
        branchId={s.fromBranchId}
        toBranchId={s.toBranchId}
        note={s.note ?? ""}
        lines={s.lines.flatMap((l) => {
          const lot = lots.find((x) => x.batchId === l.batchId);
          return lot ? [{ lot, quantity: String(l.quantity) }] : [];
        })}
      />
    </div>
  );
}

export async function ViewTransferPage({ id, saved }: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canViewTransfers(ctx)) return <Forbidden />;
  const s = await load(ctx, id);
  const notices: Record<string, MessageKey> = {
    pending: "transfers.saved.pending",
    in_transit: "transfers.saved.sent",
  };
  // The address keeps `saved` after a later step, so it only speaks while it is still true.
  const notice =
    saved === "updated" && s.status === "pending"
      ? ("stockDoc.saved" as const)
      : saved === s.status
        ? notices[saved]
        : undefined;
  const received = s.status === "received";
  const sum = (f: (l: (typeof s.lines)[number]) => number) => s.lines.reduce((n, l) => n + f(l), 0);
  const version = { version: String(s.version) };
  const endpoint = `/api/v1/stock-transfers/${id}`;
  const lotOf = (l: (typeof s.lines)[number]) =>
    l.lotNumber ? t("stockDoc.lot", { lot: l.lotNumber }) : t("held.noLot");
  return (
    <DocumentView
      business={ctx.organization.name}
      kind={t("transfers.one")}
      refNo={s.refNo}
      back={back()}
      notice={notice ? t(notice) : null}
      badge={<TransferBadge status={s.status} />}
      actions={
        <>
          {s.can.edit && (
            <Link href={`${PATH}/${id}/edit`} className={plainLinkCls}>
              {t("common.edit")}
            </Link>
          )}
          {s.can.cancel && (
            <ActionDialog
              tone="red"
              label={t("transfers.cancel")}
              title={`${t("transfers.cancel")}: ${s.refNo}`}
              hint={t(
                s.status === "pending" ? "transfers.cancel.pending" : "transfers.cancel.onTheWay",
                { place: s.fromName },
              )}
              submit={t("transfers.cancel")}
              endpoint={`${endpoint}/cancel`}
              extra={version}
              fields={[
                {
                  key: "note",
                  label: t("held.field.reason"),
                  required: true,
                  max: 300,
                  wide: true,
                },
              ]}
              initial={{ note: "" }}
            />
          )}
          {s.can.send && (
            <ActionDialog
              label={t("transfers.send")}
              title={`${t("transfers.send")}: ${s.refNo}`}
              hint={t("transfers.send.hint", { from: s.fromName, to: s.toName })}
              submit={t("transfers.send")}
              endpoint={`${endpoint}/send`}
              extra={version}
              fields={[]}
              initial={{}}
            />
          )}
          {s.can.receive && (
            <ActionDialog
              tone="green"
              label={t("transfers.receive")}
              title={`${t("transfers.receive")}: ${s.refNo}`}
              hint={t("transfers.receive.hint", { to: s.toName })}
              submit={t("transfers.receive")}
              endpoint={`${endpoint}/receive`}
              extra={version}
              fields={[
                ...s.lines.map((l) => ({
                  key: `received.${l.id}`,
                  label: `${l.productName}, ${lotOf(l)}`,
                  hint: t("transfers.sentUnits", { n: String(l.quantity), unit: l.unitName }),
                  required: true,
                  inputMode: "numeric" as const,
                  max: 7,
                })),
                { key: "note", label: t("transfers.field.receiveNote"), max: 300, wide: true },
              ]}
              initial={{
                note: "",
                ...Object.fromEntries(s.lines.map((l) => [`received.${l.id}`, String(l.quantity)])),
              }}
            />
          )}
        </>
      }
      facts={[
        ["transfers.field.from", s.fromName],
        ["transfers.field.to", s.toName],
        ["transfers.fact.added", dayAndName(s.businessDate, s.createdByName)],
        ["transfers.fact.sent", dayAndName(s.sentOn, s.sentByName)],
        ...(s.status === "cancelled"
          ? ([
              ["transfers.fact.cancelled", dayAndName(s.closedOn, s.closedByName)],
              ["held.field.reason", s.closeNote],
            ] as [MessageKey, React.ReactNode][])
          : ([
              ["transfers.fact.received", dayAndName(s.closedOn, s.closedByName)],
              ["transfers.field.receiveNote", s.closeNote],
            ] as [MessageKey, React.ReactNode][])),
        ["stockDoc.note", s.note],
      ]}
      columns={[
        ...(s.status === "pending" ? [{ labelKey: "stockDoc.col.shelf" as const }] : []),
        { labelKey: "transfers.col.sent", right: true },
        ...(received
          ? [
              { labelKey: "transfers.col.received" as const, right: true },
              { labelKey: "transfers.col.missing" as const, right: true },
            ]
          : []),
        ...(s.costVisible ? [{ labelKey: "stockDoc.col.value" as const, right: true }] : []),
      ]}
      rows={s.lines.map((l) => {
        const gone = l.quantity - (l.receivedQuantity ?? l.quantity);
        return {
          ...l,
          cells: [
            ...(s.status === "pending" ? [l.position ?? "—"] : []),
            `${l.quantity} ${l.unitName}`,
            ...(received
              ? [
                  `${l.receivedQuantity} ${l.unitName}`,
                  gone ? (
                    <span key="g" className="font-semibold text-danger">
                      {gone}
                    </span>
                  ) : (
                    "—"
                  ),
                ]
              : []),
            ...(l.unitCost === null ? [] : [formatTaka(l.quantity * l.unitCost)]),
          ],
        };
      })}
      footer={
        <ListTotals
          items={[
            { key: "sent", label: t("transfers.col.sent"), value: String(sum((l) => l.quantity)) },
            ...(received
              ? [
                  {
                    key: "received",
                    label: t("transfers.col.received"),
                    value: String(sum((l) => l.receivedQuantity ?? 0)),
                  },
                ]
              : []),
            ...(s.costVisible
              ? [
                  {
                    key: "value",
                    label: t("stockDoc.col.value"),
                    value: formatTaka(sum((l) => l.quantity * (l.unitCost ?? 0))),
                  },
                ]
              : []),
          ]}
        />
      }
      signatures={[t("transfers.sign.sent"), t("transfers.sign.received")]}
    />
  );
}
