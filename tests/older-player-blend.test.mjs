import assert from "node:assert/strict";
import test from "node:test";
import { computeExchangeXIValue, OLDER_PLAYER_BLEND, ageContribution } from "../src/lib/valuation.ts";

const base = {
  age: 33, positionGroup: "FW", leagueId: 78, standingRank: 3,
  leagueTeamCount: 18, teamPlayed: 16, teamPoints: 30,
  seasonMinutes: 1200, seasonRating: 7.8, seasonGoals: 12, seasonAssists: 4,
  recentAvgRating: null, recentGamesCount: 0, recentMinutes: 0,
  olderPlayerBlend: true,
};

test("older-player blend leaves age 28, unknown age and zero minutes unchanged, and applies above 28", () => {
  const off28 = computeExchangeXIValue({ ...base, age: 28, olderPlayerBlend: false });
  const on28 = computeExchangeXIValue({ ...base, age: 28 });
  assert.equal(on28.modelValue, off28.modelValue);
  assert.equal(on28.ageAdjustmentLog, 0);
  const off29 = computeExchangeXIValue({ ...base, age: 29, olderPlayerBlend: false });
  const on29 = computeExchangeXIValue({ ...base, age: 29 });
  assert.ok(on29.ageAdjustmentLog > 0);
  assert.ok(on29.modelValue > off29.modelValue);
  const unknownOff = computeExchangeXIValue({ ...base, age: null, olderPlayerBlend: false });
  const unknownOn = computeExchangeXIValue({ ...base, age: null });
  assert.equal(unknownOn.modelValue, unknownOff.modelValue);
  const zeroOff = computeExchangeXIValue({ ...base, seasonMinutes: 0, seasonGoals: 0, seasonAssists: 0, olderPlayerBlend: false });
  const zeroOn = computeExchangeXIValue({ ...base, seasonMinutes: 0, seasonGoals: 0, seasonAssists: 0 });
  assert.equal(zeroOn.modelValue, zeroOff.modelValue);
  assert.equal(zeroOn.ageAdjustmentLog, 0);
  const flagOff = computeExchangeXIValue({ ...base, olderPlayerBlend: false });
  assert.equal(flagOff.ageAdjustmentLog, 0);
});

test("older-player blend raises a productive veteran and ignores low output", () => {
  const off = computeExchangeXIValue({ ...base, olderPlayerBlend: false });
  const on = computeExchangeXIValue(base);
  assert.ok(on.ageAdjustmentLog > 0);
  assert.ok(on.modelValue > off.modelValue);
  const low = computeExchangeXIValue({ ...base, seasonRating: 6.2, seasonGoals: 0, seasonAssists: 0 });
  assert.equal(low.ageAdjustmentLog, 0);
  const expectedDecline = ageContribution(28) - ageContribution(33);
  assert.ok(on.ageAdjustmentLog <= 0.75 * expectedDecline + 1e-9);
});

test("older-player adjustment is capped at ln 3 and value still declines with age", () => {
  assert.equal(OLDER_PLAYER_BLEND.maxAdjustmentLog, Math.log(3));
  const capped = computeExchangeXIValue({ ...base, age: 45, seasonMinutes: 1400 });
  assert.ok(capped.ageAdjustmentLog <= Math.log(3) + 1e-9);
  let prev = computeExchangeXIValue({ ...base, age: 29 }).modelValue;
  for (const age of [30, 31, 32, 33, 34, 35, 36, 38, 40]) {
    const v = computeExchangeXIValue({ ...base, age }).modelValue;
    assert.ok(v <= prev + 1e-9, "age " + age + " value " + v + " > previous " + prev);
    prev = v;
  }
});
