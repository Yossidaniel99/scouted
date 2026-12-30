import assert from "node:assert/strict";
import test from "node:test";
import { displayedQuoteFromHistory, sharePriceChartSeries, sparklineTone } from "../src/lib/quote-change.ts";
import { cardOverall, cardTier } from "../src/lib/card-rating.ts";
import {
  careerBackfillBudget,
  compareBackfillPriority,
  estimateCareerBackfill,
} from "../src/lib/career-backfill-budget.ts";
import { backcalcCareerValues, parseTransferFeeMillions } from "../src/lib/career-value.ts";
import { isPlaceholderPhotoUrl, normalizeMediaUrl } from "../src/lib/player-media.ts";

test("reset day rebaselines daily %, weekly %, and sparkline", () => {
  const quote = displayedQuoteFromHistory([
    { date: "2026-12-28", price: 80.97, origin: "daily" },
    { date: "2026-12-29", price: 80.97, origin: "daily" },
    { date: "2026-12-30", price: 171.17, origin: "reset" },
  ]);
  assert.equal(quote.changePct, 0);
  assert.equal(quote.weekChangePct, 0);
  assert.deepEqual(quote.spark, [171.17, 171.17]);
  assert.equal(quote.lastResetDate, "2026-12-30");
  assert.equal(sparklineTone(quote.changePct), "flat");
});

test("share-price chart omits pre-reset prices and does not rescale them", () => {
  const resetDay = sharePriceChartSeries([
    { date: "2026-09-01", price: 80.97, origin: "daily" },
    { date: "2026-12-29", price: 80.97, origin: "daily" },
    { date: "2026-12-30", price: 171.17, origin: "reset" },
  ]);
  assert.deepEqual(resetDay.values, [171.17, 171.17]);
  assert.deepEqual(resetDay.labels, ["2026-12-30", "2026-12-30"]);
  assert.equal(resetDay.resetDate, "2026-12-30");
  assert.equal(resetDay.values.includes(80.97), false);

  const nextDay = sharePriceChartSeries([
    { date: "2026-12-29", price: 80.97, origin: "daily" },
    { date: "2026-12-30", price: 171.17, origin: "reset" },
    { date: "2026-12-31", price: 175.45, origin: "daily" },
  ]);
  assert.deepEqual(nextDay.values, [171.17, 175.45]);
  assert.deepEqual(nextDay.labels, ["2026-12-30", "2026-12-31"]);
});

test("day after reset uses only post-reset prices", () => {
  const quote = displayedQuoteFromHistory([
    { date: "2026-12-28", price: 80, origin: "daily" },
    { date: "2026-12-29", price: 81, origin: "daily" },
    { date: "2026-12-30", price: 171.17, origin: "reset" },
    { date: "2026-12-31", price: 175.45, origin: "daily" },
  ]);
  assert.equal(quote.changePct, 2.5);
  assert.equal(quote.weekChangePct, 2.5);
  assert.deepEqual(quote.spark, [171.17, 175.45]);
  assert.equal(sparklineTone(quote.changePct), "up");
});

test("10-day phase-in steps remain visible as daily moves", () => {
  const quote = displayedQuoteFromHistory([
    { date: "2027-01-10", price: 100, origin: "daily" },
    { date: "2027-01-11", price: 106, origin: "daily" },
    { date: "2027-01-12", price: 112.36, origin: "daily" },
  ]);
  assert.equal(quote.changePct, 6);
  assert.ok(quote.spark[0] === 100);
  assert.equal(quote.spark[quote.spark.length - 1], 112.36);
  assert.equal(sparklineTone(quote.changePct), "up");
});

test("sparkline tone follows the printed daily percent, including a flat reset", () => {
  assert.equal(sparklineTone(17.07), "up");
  assert.equal(sparklineTone(-2.04), "down");
  assert.equal(sparklineTone(0), "flat");
});

test("card overall is a log score from model value", () => {
  assert.equal(cardOverall({ modelValue: 1 }), 48);
  assert.equal(cardOverall({ modelValue: 10 }), 68);
  assert.equal(cardOverall({ modelValue: 100 }), 88);
  assert.equal(cardOverall({ modelValue: 171.17 }), 93);
  assert.equal(cardTier(93), "icon");
  assert.equal(cardTier(76), "silver");
  assert.equal(cardOverall({ seasonRating: 7.6 }), 76);
});

test("career backfill budget never spends the daily operations reserve", () => {
  assert.equal(careerBackfillBudget(1000, 800), 200);
  assert.equal(careerBackfillBudget(800, 800), 0);
  assert.equal(careerBackfillBudget(200, 800), 0);
  assert.equal(careerBackfillBudget(0, 800), 0);
});

test("backfill priority prefers higher price, then 7-day volume", () => {
  const rows = [
    { price: 10, volume7d: 900, id: "a" },
    { price: 80, volume7d: 1, id: "b" },
    { price: 80, volume7d: 50, id: "c" },
  ].sort(compareBackfillPriority);
  assert.deepEqual(rows.map((row) => row.id), ["c", "b", "a"]);
});

test("full backfill estimate stays within a handful of days at the default cap", () => {
  const estimate = estimateCareerBackfill({
    playerCount: 3117,
    meanListedSeasons: 8,
    alreadyStoredSeasonsPerPlayer: 3,
    standingsLeagueSeasons: 150,
  });
  assert.equal(estimate.requestsPerPlayer, 7);
  assert.equal(estimate.totalRequests, 21969);
  assert.ok(estimate.dailyBackfillCapacity >= 5000);
  assert.ok(estimate.daysNeeded <= 5);
});

test("career back-calc skips empty seasons and does not invent gaps", () => {
  const points = backcalcCareerValues({
    birthDate: "2000-07-21",
    positionGroup: "FW",
    today: "2026-12-30",
    seasons: [
      { season: 2023, leagueId: 39, teamId: 50, minutes: 0, rating: null, goals: 0, assists: 0, teamPlayed: 38 },
      { season: 2024, leagueId: 39, teamId: 50, minutes: 2500, rating: 7.3, goals: 22, assists: 3, teamPlayed: 34 },
      { season: 2026, leagueId: 39, teamId: 50, minutes: 1610, rating: 7.59, goals: 16, assists: 1, teamPlayed: 18 },
    ],
  });
  assert.deepEqual(points.map((point) => point.season), [2024, 2026]);
  assert.equal(points[0]?.asOf, "2025-05-31");
  assert.equal(points[1]?.asOf, "2026-12-30");
  assert.ok(points[0].modelValue > 1);
});

test("placeholder and empty photo URLs are rejected", () => {
  assert.equal(normalizeMediaUrl("  https://media.api-sports.io/football/players/1100.png  "), "https://media.api-sports.io/football/players/1100.png");
  assert.equal(isPlaceholderPhotoUrl(null), true);
  assert.equal(isPlaceholderPhotoUrl(""), true);
  assert.equal(isPlaceholderPhotoUrl("https://media.api-sports.io/football/players/0.png"), true);
  assert.equal(isPlaceholderPhotoUrl("https://media.api-sports.io/football/players/1100.png"), false);
});

test("transfer fee parser reads published fees and ignores loans", () => {
  assert.equal(parseTransferFeeMillions("€ 60M"), 60);
  assert.equal(parseTransferFeeMillions("€ 500K"), 0.5);
  assert.equal(parseTransferFeeMillions("Loan"), null);
  assert.equal(parseTransferFeeMillions("Free"), null);
  assert.equal(parseTransferFeeMillions("N/A"), null);
});
