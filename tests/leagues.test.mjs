import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTRA_LEAGUES,
  TOP_5_LEAGUES,
  universeLabel,
  visibleLeagues,
} from "../src/lib/club-meta.ts";
import { extraLeaguesEnabled } from "../src/lib/extra-leagues-flag.ts";
import {
  calendarSeasonYear,
  europeanSeasonYear,
  heuristicSeasonYear,
  pickSeasonFromApi,
} from "../src/lib/league-season.ts";
import {
  fitLeagueStrength,
  lastCompletedSeasonBefore,
  samplePriceTable,
  shrinkStrength,
} from "../src/lib/league-calibration.ts";
import { computeExchangeXIValue, leagueStrengthFor } from "../src/lib/valuation.ts";

test("extra leagues stay out of the visible universe unless the flag is on", () => {
  assert.equal(extraLeaguesEnabled(), false);
  assert.equal(visibleLeagues(false).length, 5);
  assert.equal(visibleLeagues(true).length, 10);
  assert.equal(universeLabel(false), "Top 5 European leagues");
  assert.deepEqual(
    EXTRA_LEAGUES.map((league) => league.id).sort((a, b) => a - b),
    [40, 88, 94, 144, 253],
  );
  assert.equal(TOP_5_LEAGUES.length, 5);
});

test("MLS uses the completed 2026 season until the 2027 sprint starts", () => {
  assert.equal(calendarSeasonYear(new Date("2026-12-30T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-01-15T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-02-18T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-02-19T12:00:00Z")), 2027);
  const mls = EXTRA_LEAGUES.find((league) => league.id === 253);
  assert.equal(heuristicSeasonYear(mls, new Date("2026-12-30T12:00:00Z")), 2026);
});

test("European leagues stay on the 2026-27 season through December 2026", () => {
  assert.equal(europeanSeasonYear(new Date("2026-12-30T12:00:00Z")), 2026);
  assert.equal(europeanSeasonYear(new Date("2027-06-30T12:00:00Z")), 2026);
  assert.equal(europeanSeasonYear(new Date("2027-07-01T12:00:00Z")), 2027);
});

test("API season picker ignores a future current season that has not started", () => {
  const picked = pickSeasonFromApi(
    [
      { year: 2026, start: "2026-02-21", end: "2026-12-18", current: false },
      { year: 2027, start: "2027-02-19", end: "2027-05-31", current: true },
    ],
    "2026-12-30",
    2026,
  );
  assert.equal(picked?.season, 2026);
});

test("point-in-time season uses the last completed season before the transfer", () => {
  assert.equal(lastCompletedSeasonBefore("2024-07-15", "european"), 2023);
  assert.equal(lastCompletedSeasonBefore("2025-01-15", "european"), 2023);
  assert.equal(lastCompletedSeasonBefore("2025-06-15", "european"), 2024);
  assert.equal(lastCompletedSeasonBefore("2024-07-15", "calendar"), 2023);
  assert.equal(lastCompletedSeasonBefore("2024-12-21", "calendar"), 2024);
});

test("top-5 strengths stay published and extra leagues start from the 0.85 prior", () => {
  assert.equal(leagueStrengthFor(39), 1.15);
  assert.equal(leagueStrengthFor(61), 0.92);
  assert.equal(leagueStrengthFor(94), 0.85);
  assert.equal(leagueStrengthFor(253), 0.85);
});

test("shrinkage pulls a small fee sample toward the prior", () => {
  assert.equal(shrinkStrength(0.6, 0), 0.85);
  const shrunk = shrinkStrength(0.6, 30);
  assert.ok(shrunk > 0.6 && shrunk < 0.85);
});

test("a forward well below the Premier League ceiling is cheaper in a weaker league", () => {
  const base = {
    age: 25,
    positionGroup: "FW",
    standingRank: 10,
    leagueTeamCount: 20,
    teamPlayed: 16,
    teamPoints: 20,
    seasonMinutes: 800,
    seasonRating: 6.8,
    seasonGoals: 4,
    seasonAssists: 1,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
  };
  const pl = computeExchangeXIValue({ ...base, leagueId: 39 }).modelValue;
  const weaker = computeExchangeXIValue({
    ...base,
    leagueId: 253,
    leagueTeamCount: 30,
    leagueStrengthOverride: 0.7,
  }).modelValue;
  assert.ok(pl > 20 && pl < 40, `Expected PL value around 20-40, got ${pl}`);
  assert.ok(weaker < pl, `Expected weaker league ${weaker} < PL ${pl}`);
  assert.ok(pl < 210, "Comparison must stay below the forward ceiling");
});

test("sample price table stays below the Premier League ceiling", () => {
  const rows = samplePriceTable([
    { leagueId: 94, league: "Primeira Liga", strength: 0.8 },
  ]);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.premierLeague < 210, `${row.label} hit the ceiling at ${row.premierLeague}`);
  }
});

test("strength fit recovers a weaker synthetic league", () => {
  const samples = Array.from({ length: 12 }, (_, i) => {
    const sample = {
      apiPlayerId: i + 1,
      leagueId: 94,
      fee: 1,
      transferDate: "2024-07-01",
      age: 25,
      positionGroup: "FW",
      standingRank: 6,
      leagueTeamCount: 18,
      teamPlayed: 34,
      teamPoints: 50,
      slices: [
        { season: 2023, minutes: 1800, rating: 7.0, goals: 8, assists: 3, teamPlayed: 34 },
      ],
    };
    sample.fee = computeExchangeXIValue({
      age: sample.age,
      positionGroup: "FW",
      leagueId: 94,
      standingRank: sample.standingRank,
      leagueTeamCount: sample.leagueTeamCount,
      teamPlayed: sample.teamPlayed,
      teamPoints: sample.teamPoints,
      seasonMinutes: 1800,
      seasonRating: 7.0,
      seasonGoals: 8,
      seasonAssists: 3,
      recentAvgRating: null,
      recentGamesCount: 0,
      recentMinutes: 0,
      leagueStrengthOverride: 0.72,
    }).modelValue;
    return sample;
  });
  const fitted = fitLeagueStrength(samples);
  assert.ok(fitted != null && Math.abs(fitted - 0.72) <= 0.03, `fitted ${fitted}`);
});
