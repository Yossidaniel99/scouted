import assert from "node:assert/strict";
import test from "node:test";

const {
  absenceDecay,
  blendFee,
  ABSENCE_DECAY_FLOOR,
} = await import("../src/lib/availability-value.ts");

test("long absence decay starts after three months and stops at the floor", () => {
  assert.equal(absenceDecay("2026-11-01", "2027-01-01"), 1);
  const later = absenceDecay("2026-06-01", "2027-01-01");
  assert.ok(later < 1);
  assert.ok(later >= ABSENCE_DECAY_FLOOR);
  assert.equal(absenceDecay("2024-01-01", "2027-01-01"), ABSENCE_DECAY_FLOOR);
});

test("fee blend moves value toward the decayed fee without replacing it", () => {
  const blended = blendFee(20, { fee: 37, date: "2025-06-09", adjustedFee: 30, weight: 0.2, reported: true, sourceName: null, sourceUrl: null, sourceDate: null, fromTeam: null, toTeam: null });
  assert.equal(blended, 22);
  assert.equal(blendFee(20, null), 20);
});
