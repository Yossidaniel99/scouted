import assert from "node:assert/strict";
import test from "node:test";
import {
  UNKNOWN_AGE_ASSUMPTION,
  ageForValuation,
  computeAgeFromBirthDate,
  formatPlayerAge,
  resolvePlayerAge,
  sanitizeApiAge,
  sanitizeBirthDate,
} from "../src/lib/player-age.ts";
import { computeExchangeXIValue } from "../src/lib/valuation.ts";

const ASOF = "2026-12-31";

test("birth dates that imply ages outside 15-45 are rejected", () => {
  assert.equal(computeAgeFromBirthDate("2008-04-09", ASOF), 18);
  assert.equal(computeAgeFromBirthDate("2025-05-31", ASOF), null);
  assert.equal(computeAgeFromBirthDate("0001-01-01", ASOF), null);
  assert.equal(computeAgeFromBirthDate("1970-01-01", ASOF), null);
  assert.equal(computeAgeFromBirthDate("2026-02-31", ASOF), null);
  assert.equal(sanitizeBirthDate("0001-01-01", ASOF), null);
});

test("API ages outside 15-45 are rejected and never invented", () => {
  assert.equal(sanitizeApiAge(18), 18);
  assert.equal(sanitizeApiAge(2025), null);
  assert.equal(sanitizeApiAge(12), null);
  assert.equal(sanitizeApiAge(46), null);
  assert.equal(sanitizeApiAge(null), null);
  assert.equal(
    resolvePlayerAge({ birthDate: null, apiAge: 2025, storedAge: 2025, asOfDate: ASOF }),
    null,
  );
  assert.equal(
    resolvePlayerAge({ birthDate: "2008-04-09", apiAge: 2025, asOfDate: ASOF }),
    18,
  );
});

test("unknown or garbage ages use the conservative assumption and display as a dash", () => {
  assert.equal(ageForValuation(null), UNKNOWN_AGE_ASSUMPTION);
  assert.equal(ageForValuation(2025), UNKNOWN_AGE_ASSUMPTION);
  assert.equal(formatPlayerAge(2025), "—");
  assert.equal(formatPlayerAge(null), "—");
  assert.equal(formatPlayerAge(18), "18y");
});

test("age 2025 no longer explodes Championship valuations to the ceiling", () => {
  const base = {
    positionGroup: "FW",
    leagueId: 40,
    standingRank: 12,
    leagueTeamCount: 24,
    teamPlayed: 18,
    teamPoints: 22,
    seasonMinutes: 44,
    seasonRating: 6.67,
    seasonGoals: 0,
    seasonAssists: 0,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
  };
  const garbage = computeExchangeXIValue({ ...base, age: 2025 });
  const unknown = computeExchangeXIValue({ ...base, age: null });
  const known = computeExchangeXIValue({ ...base, age: 18 });
  assert.equal(garbage.modelValue, unknown.modelValue);
  assert.ok(garbage.modelValue < 151, `garbage age still hit the ceiling: ${garbage.modelValue}`);
  assert.ok(known.modelValue < 151);
});
