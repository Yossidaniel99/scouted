import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { callWindowAt, callLockAt, isCallWindowOpen } = await import("../src/lib/daily-calls-schedule.ts");
const {
  rarityMultiplier,
  pickPoints,
  callScore,
  isCorrectRise,
  CALL_BASE_POINTS,
} = await import("../src/lib/daily-calls-score.ts");
const {
  submitDailyCall,
  resolveCallRound,
  lockDueCallRounds,
  readDailyCallsState,
  DailyCallError,
} = await import("../src/lib/daily-calls.ts");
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

async function insertBot(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $1, $2, $3, false, true, false)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

async function insertPlayer(id) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      change_pct
    ) values (
      $1, $2, $2, 'YP', 24, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, 12.5, 12.5, $2, 12.5,
      0
    )
    on conflict (id) do nothing`,
    [id, id],
  );
}

async function insertHistory(playerId, date, changePct) {
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values ($1, $2::date, 13, $3, '{}'::jsonb, 'daily')
     on conflict (player_id, price_date) do update set change_pct = excluded.change_pct`,
    [playerId, date, changePct],
  );
}

test("rarity pays more when fewer human callers picked the player", () => {
  assert.equal(rarityMultiplier(10, 10), 1);
  assert.equal(rarityMultiplier(1, 10), 10);
  assert.equal(rarityMultiplier(2, 10), 5);
  assert.equal(rarityMultiplier(1, 1), 1);
  assert.equal(pickPoints(true, 5), CALL_BASE_POINTS * 5);
  assert.equal(pickPoints(false, 10), 0);
  assert.equal(callScore([100, 0, 500]), 600);
  assert.equal(isCorrectRise(0.01), true);
  assert.equal(isCorrectRise(0), false);
  assert.equal(isCorrectRise(-1.2), false);
});

test("calls lock at 07:30 and the next window opens at 08:00 Asia/Jerusalem", () => {
  const openMorning = callWindowAt(new Date("2027-01-02T08:00:00Z"));
  assert.equal(openMorning.callDay, "2027-01-02");
  assert.equal(openMorning.status, "open");
  assert.equal(openMorning.resolveDay, "2027-01-03");

  const stillOpen = callWindowAt(new Date("2027-01-03T05:00:00Z"));
  assert.equal(stillOpen.callDay, "2027-01-02");
  assert.equal(stillOpen.status, "open");
  assert.equal(isCallWindowOpen("2027-01-02", new Date("2027-01-03T05:00:00Z")), true);

  const locked = callWindowAt(new Date("2027-01-03T05:45:00Z"));
  assert.equal(locked.callDay, "2027-01-02");
  assert.equal(locked.status, "locked");
  assert.equal(isCallWindowOpen("2027-01-02", new Date("2027-01-03T05:45:00Z")), false);

  const nextOpen = callWindowAt(new Date("2027-01-03T06:00:00Z"));
  assert.equal(nextOpen.callDay, "2027-01-03");
  assert.equal(nextOpen.status, "open");

  assert.equal(callLockAt("2027-01-02").toISOString(), "2027-01-03T05:30:00.000Z");
});

test("resolution waits for lock and the next day's stored prices", async () => {
  await insertPlayer("calla");
  await insertPlayer("callb");
  await insertPlayer("callc");
  await insertPlayer("calld");
  const alice = await insertHuman("CallAlice");
  const bob = await insertHuman("CallBob");
  const openAt = new Date("2027-01-04T10:00:00Z");
  await submitDailyCall(alice, ["calla", "callb", "callc"], openAt);
  await submitDailyCall(bob, ["calla", "callb", "calld"], openAt);

  const beforeLock = new Date("2027-01-05T05:00:00Z");
  assert.equal(await resolveCallRound("2027-01-04", beforeLock), false);

  await lockDueCallRounds(new Date("2027-01-05T05:45:00Z"));
  const lockedNoPrices = new Date("2027-01-05T05:45:00Z");
  assert.equal(await resolveCallRound("2027-01-04", lockedNoPrices), false);

  await insertHistory("calla", "2027-01-05", 2.5);
  await insertHistory("callb", "2027-01-05", -1.1);
  await insertHistory("callc", "2027-01-05", 0.4);
  await insertHistory("calld", "2027-01-05", 3.2);

  const afterPrices = new Date("2027-01-05T06:10:00Z");
  assert.equal(await resolveCallRound("2027-01-04", afterPrices), true);
  assert.equal(await resolveCallRound("2027-01-04", afterPrices), false);

  const aliceCall = await sql("select score from daily_calls where user_id = $1 and day_key = $2", [
    alice,
    "2027-01-04",
  ]);
  const bobCall = await sql("select score from daily_calls where user_id = $1 and day_key = $2", [
    bob,
    "2027-01-04",
  ]);
  // Two human callers. calla shared (1x), callc unique to Alice (2x), calld unique to Bob (2x).
  // Alice: calla rose 100, callb fell 0, callc rose 200 = 300
  // Bob: calla rose 100, callb fell 0, calld rose 200 = 300
  assert.equal(Number(aliceCall[0].score), 300);
  assert.equal(Number(bobCall[0].score), 300);
});

test("bots cannot submit calls and do not affect rarity or the leaderboard", async () => {
  await insertPlayer("calla");
  await insertPlayer("callb");
  await insertPlayer("callc");
  await insertPlayer("calle");
  const human = await insertHuman("CallHuman");
  const bot = await insertBot("CallBot");
  const openAt = new Date("2027-01-06T10:00:00Z");
  await assert.rejects(
    () => submitDailyCall(bot, ["calla", "callb", "callc"], openAt),
    (error) => error instanceof DailyCallError && error.status === 403,
  );
  await submitDailyCall(human, ["calla", "callb", "calle"], openAt);

  await sql(
    `insert into daily_call_rounds (day_key, resolve_day) values ('2027-01-06', '2027-01-07')
     on conflict do nothing`,
  );
  await sql(
    `insert into daily_calls (user_id, day_key, player_ids) values ($1, '2027-01-06', $2::text[])`,
    [bot, ["calla", "callb", "callc"]],
  );
  await sql(
    `insert into daily_call_picks (day_key, user_id, player_id) values
     ('2027-01-06', $1, 'calla'),
     ('2027-01-06', $1, 'callb'),
     ('2027-01-06', $1, 'callc')`,
    [bot],
  );

  await insertHistory("calla", "2027-01-07", 1.5);
  await insertHistory("callb", "2027-01-07", 1.1);
  await insertHistory("calle", "2027-01-07", 2.2);
  await insertHistory("callc", "2027-01-07", 4.0);

  const resolved = await resolveCallRound("2027-01-06", new Date("2027-01-07T06:10:00Z"));
  assert.equal(resolved, true);

  const humanScore = await sql("select score from daily_calls where user_id = $1 and day_key = $2", [
    human,
    "2027-01-06",
  ]);
  // One human caller, so every correct pick is 1x. All three rose: 300.
  assert.equal(Number(humanScore[0].score), 300);

  const state = await readDailyCallsState(human, new Date("2027-01-07T10:00:00Z"));
  assert.equal(state.board.some((row) => row.nickname === "CallBot"), false);
  const callerCount = await sql(
    "select human_callers from daily_call_rounds where day_key = '2027-01-06'",
  );
  assert.equal(Number(callerCount[0].human_callers), 1);
});

test("a call streak counts consecutive Jerusalem call days", async () => {
  await insertPlayer("calla");
  await insertPlayer("callb");
  await insertPlayer("callc");
  const userId = await insertHuman("CallStreak");
  await submitDailyCall(userId, ["calla", "callb", "callc"], new Date("2027-01-08T10:00:00Z"));
  await submitDailyCall(userId, ["calla", "callb", "callc"], new Date("2027-01-09T10:00:00Z"));
  const totals = await sql(
    "select current_streak, days_played, last_call_day from daily_call_totals where user_id = $1",
    [userId],
  );
  assert.equal(Number(totals[0].current_streak), 2);
  assert.equal(Number(totals[0].days_played), 2);
  assert.equal(totals[0].last_call_day, "2027-01-09");
});
