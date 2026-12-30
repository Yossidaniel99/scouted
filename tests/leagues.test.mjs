import assert from "node:assert/strict";
import test from "node:test";
import {
  EXTRA_LEAGUES,
  TRADEABLE_LEAGUES,
  TOP_5_LEAGUES,
} from "../src/lib/club-meta.ts";
import {
  calendarSeasonYear,
  europeanSeasonYear,
  heuristicSeasonYear,
  pickSeasonFromApi,
} from "../src/lib/league-season.ts";
import { computeExchangeXIValue, leagueStrengthFor } from "../src/lib/valuation.ts";

test("tradeable universe includes the original top 5 plus the five added leagues", () => {
  assert.equal(TOP_5_LEAGUES.length, 5);
  assert.deepEqual(
    EXTRA_LEAGUES.map((league) => league.id).sort((a, b) => a - b),
    [40, 88, 94, 144, 253],
  );
  assert.equal(TRADEABLE_LEAGUES.length, 10);
});

test("MLS uses the completed 2026 season until the 2027 sprint starts", () => {
  assert.equal(calendarSeasonYear(new Date("2026-12-30T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-01-15T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-02-18T12:00:00Z")), 2026);
  assert.equal(calendarSeasonYear(new Date("2027-02-19T12:00:00Z")), 2027);
  const mls = TRADEABLE_LEAGUES.find((league) => league.id === 253);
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

test("new-league strengths sit below Ligue 1 and do not change top-5 strengths", () => {
  assert.equal(leagueStrengthFor(39), 1.15);
  assert.equal(leagueStrengthFor(61), 0.92);
  assert.ok(leagueStrengthFor(94) < 0.92);
  assert.ok(leagueStrengthFor(253) < leagueStrengthFor(94));
});

test("the same player is valued lower in MLS than in the Premier League", () => {
  const base = {
    age: 26,
    positionGroup: "FW",
    standingRank: 2,
    leagueTeamCount: 20,
    teamPlayed: 17,
    teamPoints: 36,
    seasonMinutes: 1400,
    seasonRating: 7.4,
    seasonGoals: 12,
    seasonAssists: 4,
    recentAvgRating: 7.4,
    recentGamesCount: 5,
    recentMinutes: 420,
  };
  const pl = computeExchangeXIValue({ ...base, leagueId: 39 }).modelValue;
  const mls = computeExchangeXIValue({ ...base, leagueId: 253, leagueTeamCount: 30 }).modelValue;
  assert.ok(mls < pl, `Expected MLS ${mls} < PL ${pl}`);
});
