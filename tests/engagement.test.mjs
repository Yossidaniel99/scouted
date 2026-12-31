import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { isoWeekKey, monthlyWindow, seasonLabel, weeklyWindow } = await import("../src/lib/season-calendar.ts");
const { revealDailyScout, readDailyScout } = await import("../src/lib/daily-scout.ts");
const { claimStreak, readStreak, streakBonusCoins } = await import("../src/lib/streak.ts");
const { insertNotification, listNotifications, unreadNotificationCount, markNotificationsRead } = await import(
  "../src/lib/notifications.ts"
);
const { webPushConfigured } = await import("../src/lib/web-push.ts");
const { getLeaderboard } = await import("../src/lib/portfolio.ts");
const { ensureCompetitionState, readOpenSeason, readPreviewDivision } = await import("../src/lib/seasons.ts");
const { sql } = await import("../src/lib/db.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");
const { dayKeyInZone } = await import("../src/lib/day-key.ts");

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $1, $2, $3, false, false, true)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

async function insertYoungPlayer(id, age) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      season_minutes, season_appearances, season_goals, season_assists, recent_avg_rating, change_pct, week_change_pct
    ) values (
      $1, $2, $2, 'YP', $3, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, 12.5, 12.5, $2, 12.5,
      640, 8, 3, 2, 7.4, 1.2, 4.5
    )
    on conflict (id) do nothing`,
    [id, id, age],
  );
}

test("weekly keys use ISO weeks and human labels", () => {
  assert.equal(isoWeekKey(2026, 12, 28), "2026-W53");
  const weekly = weeklyWindow(new Date("2026-12-31T12:00:00Z"));
  const monthly = monthlyWindow(new Date("2026-12-31T12:00:00Z"));
  assert.equal(weekly.periodKey, "2026-W53");
  assert.equal(seasonLabel("weekly", weekly.startsAt), "Week of 28 Dec");
  assert.equal(seasonLabel("monthly", monthly.startsAt), "December 2026");
});

test("leaderboard GET path serves stored standings without rebuilding", async () => {
  await insertHuman("FastBoard");
  const started = Date.now();
  const empty = await getLeaderboard({ pageSize: 50 });
  assert.ok(Date.now() - started < 1000);
  assert.equal(empty.rows.some((row) => row.nickname === "FastBoard"), false);

  await ensureCompetitionState();
  const board = await getLeaderboard({ pageSize: 50, viewerNickname: "FastBoard" });
  assert.ok(board.rows.some((row) => row.nickname === "FastBoard"));
  const weekly = await readOpenSeason("weekly");
  assert.ok(weekly);
  assert.equal(weekly.periodKey, weeklyWindow().periodKey);
  const preview = await readPreviewDivision();
  assert.ok(preview);
  assert.ok(preview.size > 0);
});

test("daily scout reveals the same three real U21 football players once per day", async () => {
  await insertYoungPlayer("scouta", 19);
  await insertYoungPlayer("scoutb", 20);
  await insertYoungPlayer("scoutc", 21);
  await insertYoungPlayer("scoutd", 18);
  const userId = await insertHuman("ScoutUser");
  const first = await revealDailyScout(userId, "Asia/Jerusalem");
  assert.equal(first.cards.length, 3);
  assert.ok(first.cards.every((card) => card.age <= 21));
  assert.ok(first.cards.every((card) => card.seasonMinutes === 640));
  const second = await revealDailyScout(userId, "Asia/Jerusalem");
  assert.deepEqual(
    second.cards.map((card) => card.id),
    first.cards.map((card) => card.id),
  );
  const stored = await readDailyScout(userId, "Asia/Jerusalem");
  assert.equal(stored.cards?.length, 3);
});

test("daily streak credits escalating bonus cash through the ledger", async () => {
  const userId = await insertHuman("StreakUser");
  assert.equal(streakBonusCoins(1), 0.1);
  assert.equal(streakBonusCoins(7), 0.5);
  assert.equal(streakBonusCoins(12), 0.5);
  const claimed = await claimStreak(userId, "Asia/Jerusalem");
  assert.equal(claimed.credited, 0.1);
  assert.equal(claimed.streakCount, 1);
  const ledger = await sql("select kind, amount from cash_ledger where user_id = $1 and kind = 'bonus'", [userId]);
  assert.equal(ledger.length, 1);
  assert.equal(Number(ledger[0].amount), 0.1);
  const cash = await sql("select cash from users where id = $1", [userId]);
  assert.equal(Number(cash[0].cash), STARTING_CASH + 0.1);
  await assert.rejects(() => claimStreak(userId, "Asia/Jerusalem"), /already claimed/);
  const view = await readStreak(userId, "Asia/Jerusalem");
  assert.equal(view.claimedToday, true);
  assert.equal(view.todayKey, dayKeyInZone(new Date(), "Asia/Jerusalem"));
});

test("notification center stores unread alerts and web push stays off without VAPID", async () => {
  const userId = await insertHuman("NoteUser");
  const inserted = await insertNotification({
    userId,
    kind: "price_move",
    title: "Scout A is up 6.0%",
    body: "A football player you hold moved +6.00% today.",
    href: "/player/scouta",
    dedupeKey: "price:scouta:test",
  });
  assert.equal(inserted, true);
  const again = await insertNotification({
    userId,
    kind: "price_move",
    title: "Scout A is up 6.0%",
    body: "A football player you hold moved +6.00% today.",
    href: "/player/scouta",
    dedupeKey: "price:scouta:test",
  });
  assert.equal(again, false);
  assert.equal(await unreadNotificationCount(userId), 1);
  const list = await listNotifications(userId);
  assert.equal(list[0]?.title, "Scout A is up 6.0%");
  await markNotificationsRead(userId);
  assert.equal(await unreadNotificationCount(userId), 0);
  assert.equal(webPushConfigured(), false);
});
