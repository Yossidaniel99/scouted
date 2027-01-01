import assert from "node:assert/strict";
import test from "node:test";
import { formatPlayMoney, formatPlayMoneyPrecise, formatShareQuantity, formatShares, playMoneyTitle, shareWord, STARTING_CASH } from "../src/lib/format.ts";
import { qualifiesForFormRanking } from "../src/lib/form-rank.ts";

test("play-money euros use 3 significant figures and K/M/B suffixes", () => {
  assert.equal(formatPlayMoney(171.17), "€171M");
  assert.equal(formatPlayMoney(85), "€85M");
  assert.equal(formatPlayMoney(8.53), "€8.53M");
  assert.equal(formatPlayMoney(0.4), "€400K");
  assert.equal(formatPlayMoney(0.0085), "€8.5K");
  assert.equal(formatPlayMoney(0.001), "€1K");
  assert.equal(formatPlayMoney(10), "€10M");
  assert.equal(formatPlayMoney(STARTING_CASH), "€10M");
  assert.equal(formatPlayMoney(1250), "€1.25B");
  assert.equal(formatPlayMoney(10000), "€10B");
  assert.equal(formatPlayMoney(-12.4), "-€12.4M");
});

test("share quantities display up to 4 decimals", () => {
  assert.equal(formatShares(1), "1");
  assert.equal(formatShares(0.05), "0.05");
  assert.equal(formatShares(0.123456), "0.1235");
  assert.equal(shareWord(1), "share");
  assert.equal(shareWord(0.0059), "shares");
  assert.equal(formatShareQuantity(0.0059), "0.0059 shares");
});

test("form rankings require 3 of the last 5 matches and 180 minutes", () => {
  assert.equal(qualifiesForFormRanking(2, 180), false);
  assert.equal(qualifiesForFormRanking(3, 179), false);
  assert.equal(qualifiesForFormRanking(3, 180), true);
  assert.equal(qualifiesForFormRanking(5, 450), true);
});

test("precise euro amount and hover title keep the ledger coins", () => {
  assert.equal(formatPlayMoneyPrecise(171.17), "€171,170,000");
  assert.match(playMoneyTitle(171.17), /171\.17 coins/);
  assert.match(playMoneyTitle(171.17), /€171,170,000/);
});
