import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Forbidden } from "@/components/forbidden";
import { ProductForm, type ProductFormValues } from "@/components/products/product-form";
import { PositionSection } from "@/components/stock/position-section";
import { ProductStockSection } from "@/components/stock/product-stock";
import { BARCODE_TYPE_LABELS } from "@/lib/barcode";
import { addedOn } from "@/lib/contacts";
import { t, type MessageKey } from "@/lib/i18n";
import { formatTaka } from "@/lib/money";
import { formatPercentBp } from "@/lib/percent";
import { marginBp, productLabel } from "@/lib/products";
import type { StaffContext } from "@/server/auth/context";
import { extraFields } from "@/server/domain/settings";
import { requireStaff } from "@/server/auth/page-guard";
import { DomainError } from "@/server/domain/errors";
import {
  canViewProducts,
  getProduct,
  productFormOptions,
  type Product,
} from "@/server/domain/products";
import { productPositions } from "@/server/domain/product-positions";
import { canViewStock, productStock } from "@/server/domain/stock";

async function loadProduct(ctx: StaffContext, id: string): Promise<Product> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  try {
    return await getProduct(ctx, id);
  } catch (err) {
    if (err instanceof DomainError && err.status === 404) notFound();
    throw err;
  }
}

function Back({ id }: { id?: string }) {
  return (
    <Link
      href={id ? `/products/${id}` : "/products"}
      className="inline-flex w-fit items-center gap-1 text-sm text-blue-700 hover:underline print:hidden"
    >
      <ArrowLeft aria-hidden className="size-4" />
      {id ? t("products.viewTitle") : t("products.title")}
    </Link>
  );
}

const EMPTY: ProductFormValues = {
  name: "",
  genericName: "",
  strength: "",
  sku: "",
  barcodeType: "c128",
  unitId: "",
  categoryId: "",
  brandId: "",
  alertQuantity: "",
  purchasePrice: "",
  sellingPrice: "",
  rackLocation: "",
  description: "",
  packs: [],
  barcodes: [],
};

export async function NewProductPage() {
  const ctx = await requireStaff();
  if (!ctx.permissions.has("catalog.manage")) return <Forbidden />;
  const [options, extra] = await Promise.all([
    productFormOptions(ctx),
    extraFields(ctx.organization.id, "product"),
  ]);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back />
      <h1 className="text-2xl font-semibold text-navy">{t("products.addTitle")}</h1>
      {options.units.length === 0 ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {t("products.noUnits")}{" "}
          <Link href="/units" className="font-semibold underline">
            {t("nav.units")}
          </Link>
        </p>
      ) : (
        <ProductForm mode="create" {...options} extra={extra} initial={EMPTY} />
      )}
    </div>
  );
}

export async function EditProductPage({ id }: { id: string }) {
  const ctx = await requireStaff();
  if (!ctx.permissions.has("catalog.manage")) return <Forbidden />;
  const [p, options, extra] = await Promise.all([
    loadProduct(ctx, id),
    productFormOptions(ctx),
    extraFields(ctx.organization.id, "product"),
  ]);
  const money = (v: number | null) => (v === null ? "" : formatTaka(v, { symbol: false }));
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Back id={id} />
      <h1 className="text-2xl font-semibold text-navy">
        {t("products.editTitle")}: {productLabel(p)}
      </h1>
      <ProductForm
        mode="edit"
        id={p.id}
        expectedUpdatedAt={p.updatedAt}
        {...options}
        extra={extra}
        customFields={p.customFields}
        initial={{
          name: p.name,
          genericName: p.genericName ?? "",
          strength: p.strength ?? "",
          sku: p.sku,
          barcodeType: p.barcodeType,
          unitId: p.unitId,
          categoryId: p.categoryId ?? "",
          brandId: p.brandId ?? "",
          alertQuantity: p.alertQuantity === null ? "" : String(p.alertQuantity),
          purchasePrice: money(p.purchasePrice),
          sellingPrice: money(p.sellingPrice),
          rackLocation: p.rackLocation ?? "",
          description: p.description ?? "",
          packs: p.packs.map((k) => ({ unitId: k.unitId, quantity: String(k.quantity) })),
          barcodes: p.barcodes,
        }}
      />
    </div>
  );
}

export async function ViewProductPage(props: { id: string; saved?: string }) {
  const ctx = await requireStaff();
  if (!canViewProducts(ctx)) return <Forbidden />;
  const p = await loadProduct(ctx, props.id);
  const extra = await extraFields(ctx.organization.id, "product");
  const margin = marginBp(p.purchasePrice, p.sellingPrice);
  const per = ` / ${p.unitShortName}`;
  const rows: [MessageKey, React.ReactNode][] = [
    ["products.field.genericName", p.genericName],
    ["products.field.strength", p.strength],
    ["products.field.sku", p.sku],
    ["products.field.barcodeType", BARCODE_TYPE_LABELS[p.barcodeType]],
    ["products.field.category", p.categoryName],
    ["products.field.brand", p.brandName],
    ["products.field.unit", `${p.unitName} (${p.unitShortName})`],
    [
      "products.field.packs",
      p.packs.length ? (
        <ul className="flex flex-col gap-0.5">
          {p.packs.map((k) => (
            <li key={k.unitId}>
              {t("products.packOf", {
                pack: k.unitName,
                quantity: String(k.quantity),
                unit: p.unitShortName,
              })}{" "}
              <span className="text-muted">· {formatTaka(p.sellingPrice * k.quantity)}</span>
            </li>
          ))}
        </ul>
      ) : null,
    ],
    ["products.col.sellingPrice", `${formatTaka(p.sellingPrice)}${per}`],
    ...(p.costVisible
      ? ([
          [
            "products.col.purchasePrice",
            p.purchasePrice === null ? null : `${formatTaka(p.purchasePrice)}${per}`,
          ],
          ["products.field.margin", margin === null ? null : `${formatPercentBp(margin)} %`],
        ] as [MessageKey, React.ReactNode][])
      : []),
    [
      "products.field.alertQuantity",
      p.alertQuantity === null ? null : `${p.alertQuantity} ${p.unitShortName}`,
    ],
    ["products.field.rackLocation", p.rackLocation],
    ["products.field.barcodes", p.barcodes.length ? p.barcodes.join(", ") : null],
    ["products.field.description", p.description],
    [
      "products.col.status",
      p.isActive ? t("contacts.status.active") : t("contacts.status.inactive"),
    ],
    ["products.col.added", addedOn(p.createdAt)],
  ];
  const stock = canViewStock(ctx) ? await productStock(ctx, p.id) : null;
  const positions = stock ? await productPositions(ctx, p.id) : [];
  const mayOpen = ctx.permissions.has("stock.opening") && p.isActive;
  const notices: Record<string, MessageKey> = {
    created: "products.created",
    updated: "products.saved",
    opening: "stock.opening.saved",
    reversed: "stock.reversed",
  };
  const noticeKey = props.saved ? notices[props.saved] : undefined;
  const notice = noticeKey ? t(noticeKey) : null;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Back />
      {notice && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 print:hidden"
        >
          {notice}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-navy">{productLabel(p)}</h1>
        {ctx.permissions.has("catalog.manage") && (
          <Link
            href={`/products/${p.id}/edit`}
            className="h-10 rounded-md bg-blue-700 px-4 text-sm leading-10 font-semibold text-white hover:bg-blue-800 print:hidden"
          >
            {t("common.edit")}
          </Link>
        )}
      </div>
      <section className="rounded-xl border border-line bg-white p-4 shadow-sm sm:p-6">
        <h2 className="sr-only">{t("products.viewTitle")}</h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {rows.map(([k, val]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold tracking-wide text-muted uppercase">{t(k)}</dt>
              <dd className="mt-0.5 text-sm break-words whitespace-pre-line text-ink">
                {val || "—"}
              </dd>
            </div>
          ))}
          {extra.map((f) => (
            <div key={f.key} className="min-w-0">
              <dt className="text-xs font-semibold tracking-wide text-muted uppercase">
                {f.label}
              </dt>
              <dd className="mt-0.5 text-sm break-words text-ink">
                {p.customFields[f.key] || "—"}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      {stock && (
        <ProductStockSection
          stock={stock}
          productName={productLabel(p)}
          openingHref={mayOpen ? `/products/${p.id}/opening-stock` : null}
        />
      )}
      {positions.length > 0 && (
        <PositionSection
          productId={p.id}
          productName={productLabel(p)}
          positions={positions}
          general={p.rackLocation}
          mayEdit={ctx.permissions.has("catalog.manage")}
        />
      )}
    </div>
  );
}
