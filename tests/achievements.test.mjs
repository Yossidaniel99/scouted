import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { ACHIEVEMENTS } = await import("../src/lib/achievements-catalog.ts");
const { evaluateAchievements } = await import("../src/lib/achievements.ts");
const { submitDailyCall } = await import("../src/lib/daily-calls.ts");
const { sql } = await import("../src/lib/db.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $1, $2, $3, false, false, true)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

async function insertPlayer(id, age = 24) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      change_pct
    ) values (
      $1, $2, $2, 'YP', $3, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, 12.5, 12.5, $2, 12.5,
      0
    )
    on conflict (id) do nothing`,
    [id, id, age],
  );
}

test("the trophy catalog has about 40 achievements", () => {
  assert.equal(ACHIEVEMENTS.length, 40);
  assert.equal(new Set(ACHIEVEMENTS.map((row) => row.id)).size, 40);
});

test("a new account unlocks nothing and invents no history", async () => {
  const userId = await insertHuman("TrophyFresh");
  const cabinet = await evaluateAchievements(userId);
  assert.equal(cabinet.unlockedCount, 0);
  assert.equal(cabinet.items.length, 40);
  assert.ok(cabinet.items.every((item) => item.unlocked === false));
});

test("the first stored trade unlocks Opening trade idempotently", async () => {
  await insertPlayer("trophyfw");
  const userId = await insertHuman("TrophyTrade");
  await sql(
    `insert into trades (user_id, player_id, side, shares, price, total)
     values ($1, 'trophyfw', 'buy', 0.1, 12.5, 1.25)`,
    [userId],
  );
  const first = await evaluateAchievements(userId);
  const opening = first.items.find((item) => item.id === "first_trade");
  assert.equal(opening?.unlocked, true);
  assert.equal(first.newlyUnlocked.some((item) => item.id === "first_trade"), true);

  const second = await evaluateAchievements(userId);
  assert.equal(second.items.find((item) => item.id === "first_trade")?.unlocked, true);
  assert.equal(second.newlyUnlocked.some((item) => item.id === "first_trade"), false);
});

test("Daily Call streaks unlock from stored call totals", async () => {
  await insertPlayer("tcalla");
  await insertPlayer("tcallb");
  await insertPlayer("tcallc");
  const userId = await insertHuman("TrophyCalls");
  await submitDailyCall(userId, ["tcalla", "tcallb", "tcallc"], new Date("2027-02-01T10:00:00Z"));
  await submitDailyCall(userId, ["tcalla", "tcallb", "tcallc"], new Date("2027-02-02T10:00:00Z"));
  await submitDailyCall(userId, ["tcalla", "tcallb", "tcallc"], new Date("2027-02-03T10:00:00Z"));
  const cabinet = await evaluateAchievements(userId);
  assert.equal(cabinet.items.find((item) => item.id === "first_call")?.unlocked, true);
  assert.equal(cabinet.items.find((item) => item.id === "call_streak_3")?.unlocked, true);
  assert.equal(cabinet.items.find((item) => item.id === "call_streak_7")?.unlocked, false);
  assert.equal(cabinet.items.find((item) => item.id === "call_streak_7")?.progress, 3);
});

test("bots receive an empty cabinet", async () => {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ('TrophyBot', 'trophybot', 'TrophyBot', 'trophybot', $1, false, true, false)
     returning id`,
    [STARTING_CASH],
  );
  const cabinet = await evaluateAchievements(Number(rows[0].id));
  assert.equal(cabinet.items.length, 0);
  assert.equal(cabinet.unlockedCount, 0);
});
