import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("market filters collapse on small screens and sticky trade uses fixed positioning", () => {
  const browser = readFileSync(new URL("../src/components/MarketBrowser.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  assert.match(browser, /market-filters-toggle/);
  assert.match(browser, /market-filters-extra/);
  assert.match(css, /overflow-x: clip/);
  assert.match(css, /\.xi-sticky-trade[\s\S]*position: fixed/);
});
