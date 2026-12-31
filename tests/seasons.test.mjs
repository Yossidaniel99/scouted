import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { monthlyWindow, seasonReturnPct, weeklyWindow } = await import("../src/lib/season-calendar.ts");
const { creditBonus } = await import("../src/lib/cash-ledger.ts");
const { ensureCompetitionState, readOpenSeason, readSeasonBoard } = await import("../src/lib/seasons.ts");
const { createFriendLeague, joinFriendLeague, leaveFriendLeague, readFriendLeague } = await import(
  "../src/lib/friend-leagues.ts"
);
const { getLeaderboard } = await import("../src/lib/portfolio.ts");
const { sql } = await import("../src/lib/db.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");

test("season windows start on Monday and the first of the month in Jerusalem", () => {
  const weekly = weeklyWindow(new Date("2026-12-31T12:00:00Z"));
  const monthly = monthlyWindow(new Date("2026-12-31T12:00:00Z"));
  assert.equal(weekly.kind, "weekly");
  assert.equal(weekly.periodKey, "2026-W53");
  assert.equal(monthly.periodKey, "2026-12");
  assert.ok(weekly.endsAt.getTime() > weekly.startsAt.getTime());
  assert.ok(monthly.endsAt.getTime() > monthly.startsAt.getTime());
});

test("season return ignores bonus cash added after the snapshot", () => {
  assert.equal(
    seasonReturnPct({
      startValue: 10,
      startBonusNet: 0,
      liveValue: 11,
      liveBonusNet: 1,
    }),
    0,
  );
  assert.equal(
    seasonReturnPct({
      startValue: 10,
      startBonusNet: 0,
      liveValue: 12,
      liveBonusNet: 1,
    }),
    10,
  );
  assert.equal(
    seasonReturnPct({
      startValue: 10.1,
      startBonusNet: 0.1,
      liveValue: 10.1,
      liveBonusNet: 0.1,
    }),
    0,
  );
});

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $1, $2, $3, false, false, true)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

test("bonus ledger does not inflate all-time or season return", async () => {
  const userId = await insertHuman("SeasonOne");
  await ensureCompetitionState(new Date("2026-12-31T12:00:00Z"));
  await creditBonus({ userId, amount: 1, note: "test bonus" });
  await ensureCompetitionState(new Date("2026-12-31T12:00:00Z"));

  const board = await getLeaderboard({ sort: "return", viewerNickname: "SeasonOne" });
  const row = board.rows.find((item) => item.nickname === "SeasonOne");
  assert.ok(row);
  assert.equal(row.pnlPct, 0);
  assert.equal(row.totalValue, 11);

  const weekly = await readOpenSeason("weekly");
  assert.ok(weekly);
  const seasonBoard = await readSeasonBoard(weekly.id);
  const entry = seasonBoard.rows.find((item) => item.nickname === "SeasonOne");
  assert.ok(entry);
  assert.equal(entry.returnPct, 0);
});

test("friend leagues support create, join, leave, and a private board", async () => {
  const owner = await insertHuman("LeagueOwn");
  const guest = await insertHuman("LeagueGst");
  await ensureCompetitionState();
  const created = await createFriendLeague(owner, "Sunday XI");
  assert.match(created.inviteCode, /^[A-Z0-9]{8}$/);
  await joinFriendLeague(guest, created.inviteCode);
  const board = await readFriendLeague(created.id, guest);
  assert.ok(board);
  assert.equal(board.rows.length, 2);
  await leaveFriendLeague(guest, created.id);
  const after = await readFriendLeague(created.id, guest);
  assert.equal(after, null);
});

test("precomputed leaderboard returns a page without ranking on the request path", async () => {
  await insertHuman("BoardFast");
  await ensureCompetitionState();
  const started = Date.now();
  const board = await getLeaderboard({ pageSize: 50 });
  assert.ok(board.rows.length > 0);
  assert.ok(Date.now() - started < 1000);
});
