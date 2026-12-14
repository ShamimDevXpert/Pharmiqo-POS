import { expect, test } from "@playwright/test";

// Regression for D-M01.05-1: the symbol's gradient lost its id, so the "P" rendered unfilled.
test("brand symbol and favicon reference a defined gradient", async ({ request }) => {
  for (const path of ["/brand/symbol.svg", "/icon.svg"]) {
    const svg = await (await request.get(path)).text();
    for (const ref of svg.matchAll(/url\(#([^)]+)\)/g)) {
      expect(svg, `${path} must define #${ref[1]}`).toContain(`id="${ref[1]}"`);
    }
  }
});
