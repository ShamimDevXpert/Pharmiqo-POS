import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { PNG } from "pngjs";
import { openNav, signIn } from "./helpers";

const isDesktop = (name: string) => name.startsWith("desktop");

async function noSeriousA11y(page: Page) {
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual(
    [],
  );
}
async function noPageOverflow(page: Page) {
  expect(
    await page.evaluate(
      (w) => document.documentElement.scrollWidth - w,
      page.viewportSize()!.width,
    ),
  ).toBeLessThanOrEqual(0);
}

/** GS1 check digit, written here independently of the app's own function. */
function withCheckDigit(body12: string): string {
  const sum = [...body12].reduce((n, d, i) => n + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return body12 + String((10 - (sum % 10)) % 10);
}

/** Read a barcode from a PNG with ZXing, an independent decoder. */
function decodePng(png: Buffer, format: BarcodeFormat): string {
  const img = PNG.sync.read(png);
  const luminance = new Uint8ClampedArray(img.width * img.height);
  for (let i = 0; i < luminance.length; i++) {
    const o = i * 4;
    luminance[i] = Math.round(
      0.299 * img.data[o]! + 0.587 * img.data[o + 1]! + 0.114 * img.data[o + 2]!,
    );
  }
  const reader = new MultiFormatReader();
  reader.setHints(
    new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [format]],
      [DecodeHintType.TRY_HARDER, true],
    ]),
  );
  return reader
    .decode(
      new BinaryBitmap(
        new HybridBinarizer(new RGBLuminanceSource(luminance, img.width, img.height)),
      ),
    )
    .getText();
}

/** Page count and page size (in points) of a PDF produced by the browser's print engine. */
function pdfPages(pdf: Buffer) {
  const text = pdf.toString("latin1");
  const boxes = [...text.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map(
    (m) => [Number(m[1]), Number(m[2])] as const,
  );
  return { count: (text.match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length, boxes };
}
const MM = 72 / 25.4;

const EAN_BODY: Record<string, string> = {
  "desktop-1366": "894110055001",
  "desktop-1920": "894110055002",
  "tablet-768": "894110055003",
  "phone-360": "894110055004",
};

test.describe("print labels (M03.05)", () => {
  test("owner picks products by search and scan, previews and prints labels", async ({
    page,
    browser,
    baseURL,
  }, info) => {
    const project = info.project.name;
    const tag = project.replace(/-/g, "_");
    const headers = { origin: baseURL! };
    const ean = withCheckDigit(EAN_BODY[project]!);
    await signIn(page, "owner");
    const post = async (path: string, data: unknown) => {
      const res = await page.request.post(path, { data, headers });
      expect(res.status(), `${path} ${await res.text()}`).toBe(201);
      return (await res.json()) as { id: string; sku: string };
    };
    const unit = await post("/api/v1/units", {
      // No project tag here: the units spec, which runs later, counts rows that carry its tag.
      name: `Sachet L${EAN_BODY[project]!.slice(-1)}`,
      shortName: "Sach",
      allowDecimal: false,
    });
    const product = (name: string, over: Record<string, unknown> = {}) =>
      post("/api/v1/products", {
        name,
        barcodeType: "c128",
        unitId: unit.id,
        purchasePrice: "9",
        sellingPrice: "12",
        packs: [],
        barcodes: [],
        ...over,
      });
    const alpha = await product(`Labelon ${tag}`, { strength: "5 mg" });
    const scanned = await product(`Scanex ${tag}`, {
      barcodeType: "ean13",
      sku: ean,
      sellingPrice: "1234.50",
    });
    const alphaName = `Labelon ${tag} 5 mg`;

    await openNav(page, "Products", "Print Labels", isDesktop(project));
    await expect(page).toHaveURL(/\/products\/labels$/);
    await expect(page.getByRole("heading", { name: "Print Labels", level: 1 })).toBeVisible();
    if (isDesktop(project)) {
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await expect(nav.locator('[aria-current="page"]')).toHaveText("Print Labels");
    }
    const previewButton = page.getByRole("button", { name: "Preview" });
    await previewButton.click();
    await expect(page.getByRole("alert").filter({ hasText: "Add at least" })).toHaveText(
      "Add at least one product.",
    );

    // Search by words, then choose from the results.
    const box = page.getByRole("searchbox", { name: "Product name, SKU or scanned barcode" });
    await box.fill(`labelon ${tag} 5`);
    const results = page.getByRole("list", { name: "Search results" });
    await expect(results.getByRole("button")).toHaveCount(1);
    await expect(results).toContainText(`${alpha.sku} · ৳12.00 / Sach`);
    await results.getByRole("button", { name: `Add ${alphaName}` }).click();
    await expect(page.getByRole("status").filter({ hasText: "added" })).toHaveText(
      `${alphaName} added.`,
    );
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    // A scan (code + Enter) adds the product at once; a second scan counts up.
    await box.fill(ean);
    await box.press("Enter");
    const countOf = (name: string) => page.getByLabel(`Number of labels for ${name}`);
    await expect(countOf(`Scanex ${tag}`)).toHaveValue("1");
    await box.fill(ean.toLowerCase());
    await box.press("Enter");
    await expect(countOf(`Scanex ${tag}`)).toHaveValue("2");
    await expect(page.locator("#labels-table tbody tr")).toHaveCount(2);
    await box.fill("no-such-product-xyz");
    await expect(page.getByText("No active product matches.")).toBeVisible();
    await box.fill("");

    // Numbers are checked before the preview.
    await countOf(alphaName).fill("0");
    await previewButton.click();
    await expect(page.getByText("Enter a whole number from 1 to 500")).toBeVisible();
    await expect(countOf(alphaName)).toBeFocused();
    await expect(page).toHaveURL(/\/products\/labels$/);
    await countOf(alphaName).fill("3");
    await expect(page.getByText("5 labels", { exact: true })).toBeVisible();
    await page.getByLabel("Business name").check();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({ path: `qa-artifacts/M03.05/picker-${project}.png`, fullPage: true });

    // Preview on the default roll: one sticker per page.
    await previewButton.click();
    await expect(page).toHaveURL(/\/products\/labels\/preview\?/);
    await expect(page.getByRole("heading", { name: "Label preview", level: 1 })).toBeVisible();
    await expect(page.getByText("5 labels · Roll, 38 × 25 mm")).toBeVisible();
    const labels = page.locator("[data-label]");
    await expect(labels).toHaveCount(5);
    await expect(page.locator(`[data-label="${alpha.sku}"]`)).toHaveCount(3);
    const first = labels.first();
    await expect(first.locator('[data-part="business"]')).toHaveText("Nirvana Demo Pharmacy");
    await expect(first.locator('[data-part="name"]')).toHaveText(alphaName);
    await expect(first.locator('[data-part="sku"]')).toHaveText(alpha.sku);
    await expect(first.locator('[data-part="price"]')).toHaveText("৳12.00");
    await expect(first.getByRole("img", { name: `Barcode ${alpha.sku}` })).toBeVisible();
    await expect(labels.last().locator('[data-part="price"]')).toHaveText("৳1,234.50");
    // Real size: 38 × 25 mm at 96 CSS px per inch.
    const size = await first.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.width, r.height];
    });
    expect(size[0]).toBeCloseTo((38 * 96) / 25.4, 0);
    expect(size[1]).toBeCloseTo((25 * 96) / 25.4, 0);
    // No purchase price anywhere on the page.
    await expect(page.locator("main")).not.toContainText("9.00");
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.05/preview-roll-${project}.png`,
      fullPage: true,
    });

    // Print: only the stickers, one 38 × 25 mm page each.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("heading", { name: "Label preview" })).toBeHidden();
    await expect(page.locator("footer")).toBeHidden();
    await expect(page.locator("header")).toBeHidden();
    await expect(labels.first()).toBeVisible();
    const rollPdf = pdfPages(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
    expect(rollPdf.count).toBe(5);
    expect(rollPdf.boxes[0]![0]).toBeCloseTo(38 * MM, 0);
    expect(rollPdf.boxes[0]![1]).toBeCloseTo(25 * MM, 0);
    await page.emulateMedia({ media: "screen" });

    // Back to the picker: the request is kept.
    await page.getByRole("link", { name: "Change labels" }).click();
    await expect(page).toHaveURL(/\/products\/labels\?items=/);
    await expect(countOf(alphaName)).toHaveValue("3");
    await expect(countOf(`Scanex ${tag}`)).toHaveValue("2");
    await expect(page.getByLabel("Business name")).toBeChecked();

    // A4 sheet of 65, starting at sticker 64: two stickers on page 1, three on page 2.
    await page.getByLabel("Sticker size").selectOption("a4-65");
    await page.getByLabel("Start at sticker no.").fill("66");
    await previewButton.click();
    await expect(page.getByLabel("Start at sticker no.")).toBeFocused();
    await page.getByLabel("Start at sticker no.").fill("64");
    await expect(page.getByText("5 labels, 2 A4 sheets")).toBeVisible();
    await page.getByLabel("SKU under the barcode").uncheck();
    await previewButton.click();
    await expect(page).toHaveURL(/layout=a4-65/);
    await expect(page.getByText("5 labels, 2 A4 sheets · A4 sheet, 65 stickers")).toBeVisible();
    const sheets = page.getByRole("region", { name: /^Page \d+$/ });
    await expect(sheets).toHaveCount(2);
    await expect(sheets.nth(0).locator("[data-label]")).toHaveCount(2);
    await expect(sheets.nth(1).locator("[data-label]")).toHaveCount(3);
    await expect(page.locator('[data-part="sku"]')).toHaveCount(0);
    // Sticker 64 is in row 13, column 4 of 5: 10.7 + 12 × 21.2 mm down, 4.75 + 3 × 40.6 mm across.
    const at = await sheets.nth(0).evaluate((sheet) => {
      const s = sheet.getBoundingClientRect();
      const l = sheet.querySelector("[data-label]")!.getBoundingClientRect();
      return [l.left - s.left, l.top - s.top];
    });
    expect(at[0]).toBeCloseTo(((4.75 + 3 * 40.6) * 96) / 25.4, 0);
    expect(at[1]).toBeCloseTo(((10.7 + 12 * 21.2) * 96) / 25.4, 0);
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.screenshot({
      path: `qa-artifacts/M03.05/preview-a4-${project}.png`,
      fullPage: true,
    });
    await page.emulateMedia({ media: "print" });
    const a4Pdf = pdfPages(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
    expect(a4Pdf.count).toBe(2);
    expect(a4Pdf.boxes[0]![0]).toBeCloseTo(210 * MM, 0);
    expect(a4Pdf.boxes[0]![1]).toBeCloseTo(297 * MM, 0);
    await page.emulateMedia({ media: "screen" });

    // The rendered bars scan: read them back from screenshots with an independent decoder.
    if (project === "desktop-1366") {
      const sharp = await browser.newContext({
        baseURL,
        deviceScaleFactor: 4,
        viewport: { width: 1366, height: 768 },
        storageState: await page.context().storageState(),
      });
      const zoomed = await sharp.newPage();
      for (const layout of ["roll-38x25", "a4-65", "a4-24"]) {
        await zoomed.goto(
          `/products/labels/preview?items=${alpha.id}:1,${scanned.id}:1&layout=${layout}`,
        );
        const shot = (sku: string) =>
          zoomed
            .getByRole("img", { name: `Barcode ${sku}` })
            .first()
            .screenshot();
        expect(decodePng(await shot(alpha.sku), BarcodeFormat.CODE_128), layout).toBe(alpha.sku);
        expect(decodePng(await shot(ean), BarcodeFormat.EAN_13), layout).toBe(ean);
      }
      await sharp.close();
    }

    // Warnings: an inactive product is left out, a long code on a small sticker is flagged.
    const long = await product(`Longcode ${tag}`, { sku: `LONG-${tag}-0123456789-ABCDEFGH` });
    const res = await page.request.put(`/api/v1/products/${scanned.id}/status`, {
      headers,
      data: {
        active: false,
        expectedUpdatedAt: (
          (await (await page.request.get(`/api/v1/products/${scanned.id}`)).json()) as {
            updatedAt: string;
          }
        ).updatedAt,
      },
    });
    expect(res.status()).toBe(200);
    await page.goto(
      `/products/labels/preview?items=${alpha.id}:1,${scanned.id}:4,${long.id}:1,junk:1`,
    );
    await expect(labels).toHaveCount(2);
    await expect(page.getByText("Some products were left out")).toBeVisible();
    await expect(page.getByText("The request was adjusted to the limits")).toBeVisible();
    await expect(
      page.getByText(`Too long to scan reliably on this sticker: Longcode ${tag}.`),
    ).toBeVisible();
    await noSeriousA11y(page);
    await noPageOverflow(page);
    await page.goto("/products/labels/preview");
    await expect(page.getByText("Nothing to print. Go back and add products.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Print" })).toHaveCount(0);
  });

  test("cashier has no access to labels or the product search", async ({ page }) => {
    await signIn(page, "cashier");
    for (const path of ["/products/labels", "/products/labels/preview"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "You don't have access to this page" }),
      ).toBeVisible();
    }
    expect((await page.request.get("/api/v1/products/search?q=a")).status()).toBe(403);
  });
});
