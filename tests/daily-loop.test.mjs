import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { recordPlayDay, readPlayStreak } = await import("../src/lib/play-streak.ts");
const { recordAnalyticsEvent, readFunnel } = await import("../src/lib/analytics.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");
const { searchCallPlayers } = await import("../src/lib/daily-calls.ts");

test("a trade or Daily Call records a play day and starts a streak", async () => {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ('playstreak', 'playstreak', 'playstreak', 'playstreak', $1, false, false, true)
     returning id`,
    [STARTING_CASH],
  );
  const userId = Number(rows[0].id);
  const first = await recordPlayDay(userId, "trade");
  assert.equal(first.playedToday, true);
  assert.equal(first.streakCount, 1);
  const again = await recordPlayDay(userId, "daily_call");
  assert.equal(again.streakCount, 1);
  const view = await readPlayStreak(userId);
  assert.equal(view.playedToday, true);
});

test("analytics funnel counts first-party events", async () => {
  await recordAnalyticsEvent({ kind: "landing", path: "/" });
  await recordAnalyticsEvent({ kind: "join", path: "/" });
  const funnel = await readFunnel();
  assert.ok(funnel.landing >= 1);
  assert.ok(funnel.join >= 1);
});

test("Daily Call search returns suggestions even with an empty query", async () => {
  const players = await searchCallPlayers("");
  assert.ok(Array.isArray(players));
});
