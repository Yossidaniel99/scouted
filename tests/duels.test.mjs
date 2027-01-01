import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { duelReturnPct, duelWinner } = await import("../src/lib/duels-result.ts");
const { createDuel, joinDuel, closeDuel, readDuel, DuelError } = await import("../src/lib/duels.ts");
const { weeklyWindow } = await import("../src/lib/season-calendar.ts");
const { evaluateAchievements } = await import("../src/lib/achievements.ts");
const { sql } = await import("../src/lib/db.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest, portfolio_value)
     values ($1, $2, $1, $2, $3, false, false, true, $3)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

test("duel returns ignore bonus cash and the higher return wins", () => {
  assert.equal(
    duelReturnPct({ startValue: 10, startBonusNet: 0, liveValue: 11, liveBonusNet: 0 }),
    10,
  );
  assert.equal(
    duelReturnPct({ startValue: 10.5, startBonusNet: 0.5, liveValue: 11.5, liveBonusNet: 0.5 }),
    10,
  );
  assert.equal(duelWinner(1, 2, 4.2, 1.1), 1);
  assert.equal(duelWinner(1, 2, 1.1, 4.2), 2);
  assert.equal(duelWinner(1, 2, 2, 2), null);
});

test("the duel window is Monday to Sunday in Israel time", () => {
  const week = weeklyWindow(new Date("2027-01-01T12:00:00Z"));
  assert.equal(week.periodKey, "2026-W53");
  assert.equal(week.startsAt.toISOString(), "2026-12-27T22:00:00.000Z");
  assert.equal(week.endsAt.toISOString(), "2027-01-03T22:00:00.000Z");
});

test("a friend can join with the 4-letter code and the higher return wins", async () => {
  const alice = await insertHuman("DuelAlice");
  const bob = await insertHuman("DuelBob");
  const created = await createDuel(alice, new Date("2027-01-06T10:00:00Z"));
  assert.equal(created.joinCode.length, 4);
  assert.equal(created.status, "open");
  const joined = await joinDuel(bob, created.joinCode, new Date("2027-01-06T11:00:00Z"));
  assert.equal(joined.status, "live");
  assert.equal(joined.opponent?.userId, bob);

  await sql("update users set cash = 12, portfolio_value = 12 where id = $1", [alice]);
  await sql("update users set cash = 11, portfolio_value = 11 where id = $1", [bob]);
  await closeDuel(created.id, new Date("2027-01-11T00:00:00Z"));
  const closed = await readDuel(created.id, alice);
  assert.equal(closed?.status, "closed");
  assert.equal(closed?.winnerUserId, alice);

  const cabinet = await evaluateAchievements(alice);
  assert.equal(cabinet.items.find((item) => item.id === "create_duel")?.unlocked, true);
  assert.equal(cabinet.items.find((item) => item.id === "join_duel")?.unlocked, false);
  assert.equal(cabinet.items.find((item) => item.id === "win_duel")?.unlocked, true);
  const bobCabinet = await evaluateAchievements(bob);
  assert.equal(bobCabinet.items.find((item) => item.id === "join_duel")?.unlocked, true);
  assert.equal(bobCabinet.items.find((item) => item.id === "win_duel")?.unlocked, false);
});

test("bots cannot create or join duels", async () => {
  const human = await insertHuman("DuelHuman");
  const botRows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest, portfolio_value)
     values ('DuelBot', 'duelbot', 'DuelBot', 'duelbot', $1, false, true, false, $1)
     returning id`,
    [STARTING_CASH],
  );
  const bot = Number(botRows[0].id);
  await assert.rejects(
    () => createDuel(bot),
    (error) => error instanceof DuelError && error.status === 403,
  );
  const created = await createDuel(human, new Date("2027-01-13T10:00:00Z"));
  await assert.rejects(
    () => joinDuel(bot, created.joinCode),
    (error) => error instanceof DuelError && error.status === 403,
  );
});
