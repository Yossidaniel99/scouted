import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import {
  computeExchangeXIValue,
  evaluatePlayerDaily,
  formFactor,
  newsFactor,
  stepDailyPrice,
} from "../src/lib/valuation.ts";
import { buildSeasonBaseline } from "../src/lib/valuation.ts";

test("computeExchangeXIValue is monotonic in rating, goals, minutes, and club strength", () => {
  const base = {
    age: 24,
    positionGroup: "FW",
    leagueId: 39,
    standingRank: 10,
    leagueTeamCount: 20,
    teamPlayed: 17,
    teamPoints: 24,
    seasonMinutes: 900,
    seasonRating: 6.9,
    seasonGoals: 4,
    seasonAssists: 2,
    recentAvgRating: 6.9,
    recentGamesCount: 5,
    recentMinutes: 400,
  };
  const vBase = computeExchangeXIValue(base).modelValue;
  const vHigherRating = computeExchangeXIValue({ ...base, seasonRating: 7.8 }).modelValue;
  const vMoreGoals = computeExchangeXIValue({ ...base, seasonGoals: 14 }).modelValue;
  const vBetterClub = computeExchangeXIValue({ ...base, standingRank: 1, teamPoints: 42 }).modelValue;
  const vOlder = computeExchangeXIValue({ ...base, age: 34 }).modelValue;

  assert.ok(vHigherRating > vBase, "Higher rating must increase V");
  assert.ok(vMoreGoals > vBase, "More goals must increase V");
  assert.ok(vBetterClub > vBase, "Stronger club must increase V");
  assert.ok(vOlder < vBase, "Age 34 must be lower than peak age 24");
});

test("teen damping prevents unplayed 17-year-old from getting inflated value", () => {
  const unplayedTeen = computeExchangeXIValue({
    age: 17,
    positionGroup: "FW",
    leagueId: 39,
    standingRank: 1,
    leagueTeamCount: 20,
    teamPlayed: 17,
    teamPoints: 40,
    seasonMinutes: 15,
    seasonRating: 7.5,
    seasonGoals: 0,
    seasonAssists: 0,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
  });
  assert.equal(unplayedTeen.teenDamped, true);
  assert.ok(unplayedTeen.modelValue < 15, `Expected damped teen < 15, got ${unplayedTeen.modelValue}`);
});

test("formFactor is capped at ±10% and newsFactor decays with 3-day half-life capped at ±6%", () => {
  const hot = formFactor(
    { gamesPlayed: 5, avgRating: 9.5, totalMinutes: 450, goals: 10, assists: 5, yellowCards: 0, redCards: 0 },
    "FW",
  );
  assert.equal(hot.factor, 1.1);

  const cold = formFactor(
    { gamesPlayed: 5, avgRating: 4.5, totalMinutes: 100, goals: 0, assists: 0, yellowCards: 4, redCards: 2 },
    "FW",
  );
  assert.equal(cold.factor, 0.9);

  const news = newsFactor(
    [
      {
        headline: "Wins Golden Boy award",
        source: "BBC Sport",
        url: "https://www.bbc.com/sport/1",
        publishedAt: "2026-12-27T23:59:59Z", // exactly 3 days before 2026-12-30 -> 0.5x decay
        impactPct: 2.0,
      },
    ],
    "2026-12-30",
  );
  assert.ok(Math.abs(news.detail.deltaPct - 1.0) < 0.05, `Expected ~1.0% after 3-day half-life, got ${news.detail.deltaPct}`);
});

test("stepDailyPrice moves toward target and caps daily move at ±6%", () => {
  const mild = stepDailyPrice(100, 104);
  assert.equal(mild.dailyPrice, 101.2);
  assert.equal(mild.capped, false);
  assert.equal(stepDailyPrice(100, 104, { legacy: true }).dailyPrice, 104);

  const hugeUp = stepDailyPrice(100, 200);
  assert.equal(hugeUp.dailyPrice, 106);
  assert.equal(hugeUp.capped, true);

  const hugeDown = stepDailyPrice(100, 20);
  assert.equal(hugeDown.dailyPrice, 94);
  assert.equal(hugeDown.capped, true);

  const rounded = stepDailyPrice(1.09, 2.21);
  assert.equal(rounded.dailyPrice, 1.15);
  assert.ok(Math.abs(rounded.changePct) <= 6);
  assert.equal(rounded.capped, true);
});

test("evaluatePlayerDaily opens new players at T and applies the same daily cap to legacy players", () => {
  const modelInput = {
    age: 25,
    positionGroup: "FW",
    leagueId: 39,
    standingRank: 2,
    leagueTeamCount: 20,
    teamPlayed: 17,
    teamPoints: 36,
    seasonMinutes: 1400,
    seasonRating: 7.5,
    seasonGoals: 12,
    seasonAssists: 3,
    recentAvgRating: 7.6,
    recentGamesCount: 5,
    recentMinutes: 430,
  };
  const recentForm = {
    gamesPlayed: 5,
    avgRating: 7.6,
    totalMinutes: 430,
    goals: 4,
    assists: 1,
    yellowCards: 1,
    redCards: 0,
  };
  const fresh = evaluatePlayerDaily({
    modelInput,
    recentForm,
    newsItems: [],
    prevPrice: null,
    asOfDate: "2026-12-30",
  });
  assert.equal(fresh.dailyPrice, fresh.targetPrice);

  const legacy = evaluatePlayerDaily({
    modelInput,
    recentForm,
    newsItems: [],
    prevPrice: 180,
    asOfDate: "2026-12-30",
  });
  if (legacy.targetPrice < 180 * 0.94) {
    assert.equal(legacy.dailyPrice, 169.2); // capped at -6%
    assert.equal(legacy.capped, true);
  } else if (legacy.targetPrice > 180 * 1.06) {
    assert.equal(legacy.dailyPrice, 190.8); // capped at +6%
    assert.equal(legacy.capped, true);
  } else {
    assert.equal(legacy.dailyPrice, legacy.targetPrice);
  }
});

test("migrations 001..009 apply cleanly", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
    assert.ok(files.includes("009_valuation_model.sql"));
    for (const f of files) {
      await db.exec(await readFile(`migrations/${f}`, "utf8"));
    }
    const cols = await db.query(
      "select column_name from information_schema.columns where table_name = 'players' and column_name in ('model_value','target_price','price_factors','price_valued')",
    );
    assert.equal(cols.rows.length, 4);
  } finally {
    await db.close();
  }
});

test("older high-output players retain more current value than low-output veterans", () => {
  const base = {
    age: 33, positionGroup: "FW", leagueId: 78, standingRank: 3,
    leagueTeamCount: 18, teamPlayed: 16, teamPoints: 30,
    seasonMinutes: 1200, seasonRating: 7.8, seasonGoals: 12, seasonAssists: 4,
    recentAvgRating: null, recentGamesCount: 0, recentMinutes: 0,
  };
  const high = computeExchangeXIValue(base);
  const low = computeExchangeXIValue({ ...base, seasonRating: 6.2, seasonGoals: 0, seasonAssists: 0 });
  assert.equal(high.currentPerformanceWeight, 0);
  assert.equal(low.currentPerformanceWeight, 0);
  assert.ok(high.modelValue > low.modelValue);
  assert.ok(computeExchangeXIValue({ ...base, age: 36 }).modelValue < high.modelValue);
  assert.equal(computeExchangeXIValue({ ...base, age: 22 }).ageAdjustmentLog, 0);
});

test("multi-season baseline lifts a player with few current minutes", () => {
  const currentOnly = buildSeasonBaseline([
    { season: 2026, minutes: 168, rating: 6.7, goals: 1, assists: 1, teamPlayed: 16 },
  ]);
  const blended = buildSeasonBaseline([
    { season: 2026, minutes: 168, rating: 6.7, goals: 1, assists: 1, teamPlayed: 16 },
    { season: 2025, minutes: 685, rating: 6.68, goals: 3, assists: 4, teamPlayed: 34 },
    { season: 2024, minutes: 1804, rating: 7.54, goals: 12, assists: 2, teamPlayed: 34 },
  ]);
  assert.ok(currentOnly && blended);
  assert.ok(blended.minutesShare > currentOnly.minutesShare);
  assert.deepEqual(blended.seasonsUsed, [2026, 2025, 2024]);
});
