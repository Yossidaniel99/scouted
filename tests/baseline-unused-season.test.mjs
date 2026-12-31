import assert from "node:assert/strict";
import test from "node:test";

const { buildSeasonBaseline, UNUSED_CURRENT_SEASON_MIN_TEAM_MATCHES } = await import("../src/lib/valuation.ts");

test("unused current season stays in the baseline after enough team matches", () => {
  assert.equal(UNUSED_CURRENT_SEASON_MIN_TEAM_MATCHES, 6);
  const droppedEarly = buildSeasonBaseline([
    { season: 2026, minutes: 0, rating: null, goals: 0, assists: 0, teamPlayed: 3 },
    { season: 2025, minutes: 2857, rating: 7.21, goals: 0, assists: 0, teamPlayed: 38 },
  ]);
  const kept = buildSeasonBaseline([
    { season: 2026, minutes: 0, rating: null, goals: 0, assists: 0, teamPlayed: 16 },
    { season: 2025, minutes: 2857, rating: 7.21, goals: 0, assists: 0, teamPlayed: 38 },
  ]);
  assert.ok(droppedEarly && kept);
  assert.deepEqual(droppedEarly.seasonsUsed, [2025]);
  assert.ok(droppedEarly.minutesShare > 0.8);
  assert.deepEqual(kept.seasonsUsed, [2026, 2025]);
  assert.ok(kept.minutesShare < droppedEarly.minutesShare * 0.6);
});

test("partial current minutes keep their real share", () => {
  const partial = buildSeasonBaseline([
    { season: 2026, minutes: 168, rating: 6.7, goals: 1, assists: 1, teamPlayed: 16 },
    { season: 2025, minutes: 685, rating: 6.68, goals: 3, assists: 4, teamPlayed: 34 },
  ]);
  assert.ok(partial);
  assert.deepEqual(partial.seasonsUsed, [2026, 2025]);
  const currentShare = 168 / (16 * 90);
  const priorShare = 685 / (34 * 90);
  const expected = 0.5 * currentShare + 0.5 * priorShare;
  assert.ok(Math.abs(partial.minutesShare - expected) < 0.02);
});

test("unknown team matches do not treat a zero current season as unused", () => {
  const baseline = buildSeasonBaseline([
    { season: 2026, minutes: 0, rating: null, goals: 0, assists: 0, teamPlayed: null },
    { season: 2024, minutes: 3510, rating: 6.87, goals: 0, assists: 0, teamPlayed: 38 },
  ]);
  assert.ok(baseline);
  assert.deepEqual(baseline.seasonsUsed, [2024]);
});
