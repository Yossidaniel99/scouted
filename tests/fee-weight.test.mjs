import assert from "node:assert/strict";
import test from "node:test";
const { feeAnchorFor, FEE_MAX_WEIGHT, FEE_WINDOW_YEARS } = await import("../src/lib/availability-value.ts");

test("fee anchor weight is 50% at the transfer and fades to zero over 4 years", () => {
  assert.equal(FEE_MAX_WEIGHT, 0.5);
  assert.equal(FEE_WINDOW_YEARS, 4);
  const ctx = { feesByPlayer: new Map([[1, [{ fee: 40, date: "2027-01-01", adjustedFee: 40, weight: 0, reported: false, sourceName: null, sourceUrl: null, sourceDate: null, fromTeam: null, toTeam: null }]]]) };
  const fresh = feeAnchorFor(ctx, 1, "2027-01-01", 25);
  assert.equal(fresh.weight, 0.5);
  const twoYears = feeAnchorFor(ctx, 1, "2029-01-01", 27);
  assert.ok(Math.abs(twoYears.weight - 0.25) < 0.01);
  const old = feeAnchorFor(ctx, 1, "2031-01-02", 29);
  assert.equal(old, null);
});
