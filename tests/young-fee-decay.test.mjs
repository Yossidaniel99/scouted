import assert from "node:assert/strict";
import test from "node:test";
const { feeDecayFactor, feeAnchorFor, FEE_YOUNG_AGE, FEE_YOUNG_TIME_DECAY_PER_YEAR } = await import("../src/lib/availability-value.ts");

function ageTerm(age) {
  const dev = (age - 24) / 5;
  return -0.8278 * dev + 0.1393 * dev * dev - 0.714 * (Math.max(0, age - 29) / 5);
}
function normal(years, age) {
  const ageFactor = age == null ? 1 : Math.min(1, Math.exp(ageTerm(age) - ageTerm(age - years)));
  return Math.pow(0.85, years) * ageFactor;
}

test("young fee decay is 5% a year with no age-curve reduction while under 27", () => {
  assert.equal(FEE_YOUNG_AGE, 27);
  assert.equal(FEE_YOUNG_TIME_DECAY_PER_YEAR, 0.05);
  const factor = feeDecayFactor(1.5, 25.5);
  assert.ok(Math.abs(factor - Math.pow(0.95, 1.5)) < 1e-12);
  assert.ok(factor > normal(1.5, 25.5));
});

test("young fee decay returns to the normal rate after age 27", () => {
  // Transferred at 25, now 29: 2 years young, 2 years normal from age 27.
  const factor = feeDecayFactor(4, 29);
  const expected = Math.pow(0.95, 2) * normal(2, 29);
  assert.ok(Math.abs(factor - expected) < 1e-12);
});

test("players transferred at 27 or older, and unknown ages, keep the normal decay", () => {
  assert.ok(Math.abs(feeDecayFactor(2, 30) - normal(2, 30)) < 1e-12);
  assert.ok(Math.abs(feeDecayFactor(2, 29) - normal(2, 29)) < 1e-12);
  assert.ok(Math.abs(feeDecayFactor(2, null) - Math.pow(0.85, 2)) < 1e-12);
});

test("blend weight is unchanged by the slower decay", () => {
  const ctx = { feesByPlayer: new Map([[1, [{ fee: 37, date: "2025-06-09", adjustedFee: 37, weight: 0, reported: true, sourceName: null, sourceUrl: null, sourceDate: null, fromTeam: null, toTeam: null }]]]) };
  const anchor = feeAnchorFor(ctx, 1, "2027-01-01", 25.5);
  const years = (Date.parse("2027-01-01") - Date.parse("2025-06-09")) / 86400000 / 365.25;
  assert.ok(Math.abs(anchor.weight - 0.5 * (1 - years / 4)) < 0.002);
  assert.ok(anchor.adjustedFee > 37 * normal(years, 25.5));
});
