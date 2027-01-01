import assert from "node:assert/strict";
import test from "node:test";
const { resolveFeeRights } = await import("../src/lib/fee-rights.ts");
const { feeAnchorFor } = await import("../src/lib/availability-value.ts");

test("partial economic rights scale the reported fee to an implied 100%", () => {
  const rights = resolveFeeRights(25, "50.000");
  assert.deepEqual(rights, { fee: 50, reportedFee: 25, rightsPct: 50 });
  const anchor = { ...rights, date: "2027-01-01", adjustedFee: 0, weight: 0, reported: true, sourceName: "FC Porto", sourceUrl: "https://www.fcporto.pt", sourceDate: "2026-08-19", fromTeam: "FC Porto", toTeam: "AS Roma" };
  const ctx = { feesByPlayer: new Map([[404097, [anchor]]]) };
  const result = feeAnchorFor(ctx, 404097, "2027-01-01", null);
  assert.equal(result.adjustedFee, 50);
  assert.equal(result.reportedFee, 25);
  assert.equal(result.rightsPct, 50);
});

test("full transfers are unchanged and invalid rights shares are rejected", () => {
  assert.deepEqual(resolveFeeRights(40, 100), { fee: 40 });
  assert.deepEqual(resolveFeeRights(40, null), { fee: 40 });
  for (const bad of [0, -10, 101, "x"]) assert.throws(() => resolveFeeRights(25, bad));
});
