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
  assert.match(css, /\.xi-sticky-trade\[data-hidden="true"\]/);
  const sticky = readFileSync(new URL("../src/components/StickyTradeBar.tsx", import.meta.url), "utf8");
  const playerPage = readFileSync(new URL("../src/app/player/[id]/page.tsx", import.meta.url), "utf8");
  const trade = readFileSync(new URL("../src/components/TradePanel.tsx", import.meta.url), "utf8");
  assert.match(sticky, /getBoundingClientRect/);
  assert.match(sticky, /rect\.bottom < 0/);
  assert.match(sticky, /trade-panel/);
  assert.match(playerPage, /StickyTradeBar/);
  assert.match(trade, /id="trade-panel"/);
});
