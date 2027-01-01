import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const { availabilityFor } = await import("../src/lib/availability-value.ts");

function ctx(overrides = {}) {
  return {
    fixturesByTeam: new Map([[1, [
      { fixtureId: 1, date: "2026-10-01" },
      { fixtureId: 2, date: "2026-10-08" },
      { fixtureId: 3, date: "2026-10-15" },
      { fixtureId: 4, date: "2026-10-22" },
    ]]]),
    listedByPlayer: new Map(),
    fixturesWithSquadList: new Set([1, 2, 3, 4]),
    playedDatesByPlayer: new Map(),
    injuryReasonByPlayer: new Map(),
    injuredFlagByPlayer: new Map(),
    injuryEventsByPlayer: new Map(),
    sidelinedByPlayer: new Map(),
    feesByPlayer: new Map(),
    ...overrides,
  };
}

test("squad absence alone is not unavailable but is labelled honestly", () => {
  const status = availabilityFor(ctx(), { apiPlayerId: 9, teamId: 1 }, "2026-11-01");
  assert.equal(status.unavailable, false);
  assert.equal(status.via, "absent");
  assert.match(status.reason ?? "", /^Not in matchday squad since /);
});

test("a source injury record makes the player unavailable", () => {
  const status = availabilityFor(
    ctx({ injuredFlagByPlayer: new Map([[9, { injured: true, date: "2026-10-02", reason: "Ankle Injury" }]]) }),
    { apiPlayerId: 9, teamId: 1 },
    "2026-11-01",
  );
  assert.equal(status.unavailable, true);
  assert.match(status.reason ?? "", /Ankle Injury/);
});

test("squad absences count toward damping again", () => {
  const src = readFileSync(new URL("../src/lib/unused-season-damping.ts", import.meta.url), "utf8");
  assert.equal(src.includes("benchedNonInjury"), false);
});
