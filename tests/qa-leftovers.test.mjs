import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { readPlayStreak } = await import("../src/lib/play-streak.ts");
const { readDailyCallsState } = await import("../src/lib/daily-calls.ts");
const { callWindowAt } = await import("../src/lib/daily-calls-schedule.ts");
const { registerPasswordAccount } = await import("../src/lib/password-accounts.ts");
const { personalYesterdaySummary } = await import("../src/lib/yesterday-personal.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");

test("header install control, market spacing, pitch value, and nav contrast stay in source", () => {
  const pwa = readFileSync(new URL("../src/components/PwaRegister.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const market = readFileSync(new URL("../src/components/MarketStrip.tsx", import.meta.url), "utf8");
  const pitch = readFileSync(new URL("../src/components/LineupPitch.tsx", import.meta.url), "utf8");
  const calls = readFileSync(new URL("../src/components/DailyCallsBoard.tsx", import.meta.url), "utf8");
  const today = readFileSync(new URL("../src/components/TodayHome.tsx", import.meta.url), "utf8");
  const yesterday = readFileSync(new URL("../src/app/calls/yesterday/page.tsx", import.meta.url), "utf8");
  const card = readFileSync(new URL("../src/lib/best-call-card.tsx", import.meta.url), "utf8");
  const sticky = readFileSync(new URL("../src/components/StickyTradeBar.tsx", import.meta.url), "utf8");

  assert.match(pwa, /xi-install-header/);
  assert.match(pwa, /aria-label="Install app"/);
  assert.match(css, /\.xi-install-header/);
  assert.match(css, /\.xi-day-change/);
  assert.match(css, /color: #d7deea/);
  assert.match(market, /gap: 4/);
  assert.match(pitch, /formatPlayMoney\(holding\.value\)/);
  assert.match(pitch, /P&L/);
  assert.match(calls, /state\.playStreak/);
  assert.match(calls, /YesterdayReveal/);
  assert.match(today, /personalYesterdaySummary/);
  assert.match(yesterday, /personalYesterdaySummary/);
  assert.match(card, /fontSize: 84/);
  const profile = readFileSync(new URL("../src/app/profile/page.tsx", import.meta.url), "utf8");
  assert.match(profile, /placement="profile"/);
  assert.match(sticky, /rect\.bottom < 0/);
  assert.match(sticky, /useState\(false\)/);
});

test("a Daily Call without a play_streaks row repairs the shared play streak", async () => {
  const today = callWindowAt(new Date()).callDay;
  const users = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ('streakfix', 'streakfix', 'streakfix', 'streakfix', $1, false, false, true)
     returning id`,
    [STARTING_CASH],
  );
  const userId = Number(users[0].id);
  await sql(
    `insert into daily_call_rounds (day_key, resolve_day)
     values ($1, $2)
     on conflict do nothing`,
    [today, today],
  );
  await sql(
    `insert into daily_calls (user_id, day_key, player_ids, submitted_at, score)
     values ($1, $2, $3::text[], now(), null)`,
    [userId, today, ["a", "b", "c"]],
  );
  await sql(
    `insert into daily_call_totals (user_id, total_score, days_played, current_streak, best_streak, last_call_day)
     values ($1, 0, 1, 1, 1, $2)`,
    [userId, today],
  );

  const streak = await readPlayStreak(userId);
  assert.equal(streak.streakCount, 1);
  const state = await readDailyCallsState(userId);
  assert.equal(state.playStreak, 1);
  assert.equal(state.totals.currentStreak, 1);
});

test("personal yesterday summary names hits and points", () => {
  assert.equal(
    personalYesterdaySummary({
      dayKey: "2027-01-01",
      playerIds: ["a", "b", "c"],
      submittedAt: "2027-01-01T10:00:00.000Z",
      score: 300,
      picks: [
        { id: "a", shortName: "A", club: "A", position: "FW", price: 1, changePct: 1, changePctResolved: 1, correct: true, callerCount: 1, rarityMult: 1, points: 100 },
        { id: "b", shortName: "B", club: "B", position: "MF", price: 1, changePct: 0, changePctResolved: 0, correct: false, callerCount: 1, rarityMult: 1, points: 0 },
        { id: "c", shortName: "C", club: "C", position: "DF", price: 1, changePct: 0, changePctResolved: 0, correct: false, callerCount: 1, rarityMult: 1, points: 0 },
      ],
    }),
    "Yesterday: 1/3 right, +300 pts",
  );
});

test("a guest named qa_guest gets the username as display name on register", async () => {
  const guests = await sql(
    `insert into users (
       nickname, nickname_normalized, display_name, display_name_normalized,
       cash, is_house, is_guest
     ) values ('qa_guest', 'qa_guest', 'qa_guest', 'qa_guest', $1, false, true)
     returning id`,
    [STARTING_CASH],
  );
  const created = await registerPasswordAccount({
    username: "QaScout",
    password: "correct horse",
    guestUserId: Number(guests[0].id),
  });
  assert.equal(created.user.displayName, "QaScout");
  assert.equal(created.user.username, "QaScout");
});
