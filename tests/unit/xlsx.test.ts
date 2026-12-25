import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { toXlsx } from "@/lib/xlsx";

describe("toXlsx", () => {
  const bytes = toXlsx(
    "Agents",
    ["Name", "Commission"],
    [
      ['রহিম <&> "x"', 5],
      ["=HYPERLINK(1)", 12.5],
      [null, undefined],
    ],
  );
  const files = unzipSync(bytes);

  it("is a zip with the required parts", () => {
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]); // "PK"
    expect(Object.keys(files).sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/_rels/workbook.xml.rels",
        "xl/styles.xml",
        "xl/workbook.xml",
        "xl/worksheets/sheet1.xml",
      ].sort(),
    );
  });

  it("writes escaped Unicode strings and numbers, never formulas", () => {
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain("রহিম &lt;&amp;&gt; &quot;x&quot;");
    expect(sheet).toContain('<c r="B2"><v>5</v></c>');
    expect(sheet).toContain('<c r="B3"><v>12.5</v></c>');
    expect(sheet).toContain('t="inlineStr"><is><t xml:space="preserve">=HYPERLINK(1)</t>');
    expect(sheet).not.toContain("<f>");
    expect(sheet).toContain('<row r="4"></row>');
  });

  it("names columns past Z correctly", () => {
    const wide = toXlsx(
      "W",
      Array.from({ length: 28 }, (_, i) => `c${i}`),
      [],
    );
    const sheet = strFromU8(unzipSync(wide)["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('r="AA1"');
    expect(sheet).toContain('r="AB1"');
  });
});
