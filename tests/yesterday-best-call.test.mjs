import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { revealCallDay, readYesterdayBestCall } = await import("../src/lib/yesterday-best-call.ts");
const { submitDailyCall, resolveCallRound } = await import("../src/lib/daily-calls.ts");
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

test("the morning reveal uses the previous call day", () => {
  assert.equal(revealCallDay(new Date("2027-01-10T10:00:00Z")), "2027-01-09");
  assert.equal(revealCallDay(new Date("2027-01-10T05:45:00Z")), "2027-01-08");
});

test("yesterday's best call is the rarest successful human pick", async () => {
  await insertPlayer("yb1");
  await insertPlayer("yb2");
  await insertPlayer("yb3");
  await insertPlayer("yb4");
  const a = await insertHuman("BestA");
  const b = await insertHuman("BestB");
  const c = await insertHuman("BestC");
  const openAt = new Date("2027-01-11T10:00:00Z");
  await submitDailyCall(a, ["yb1", "yb2", "yb3"], openAt);
  await submitDailyCall(b, ["yb1", "yb2", "yb4"], openAt);
  await submitDailyCall(c, ["yb1", "yb2", "yb3"], openAt);
  await insertHistory("yb1", "2027-01-12", 1.2);
  await insertHistory("yb2", "2027-01-12", -0.4);
  await insertHistory("yb3", "2027-01-12", 2.8);
  await insertHistory("yb4", "2027-01-12", 4.1);
  assert.equal(await resolveCallRound("2027-01-11", new Date("2027-01-12T06:10:00Z")), true);

  const reveal = await readYesterdayBestCall(new Date("2027-01-12T10:00:00Z"));
  assert.equal(reveal.status, "ready");
  assert.equal(reveal.callDay, "2027-01-11");
  assert.equal(reveal.humanCallers, 3);
  // yb4 was picked by one of three callers and rose; yb3 by two; yb1 by all three.
  assert.equal(reveal.best?.playerId, "yb4");
  assert.equal(reveal.best?.callerCount, 1);
  assert.equal(reveal.best?.callers[0]?.nickname, "BestB");
  assert.deepEqual(
    reveal.top.map((pick) => pick.playerId),
    ["yb4", "yb3", "yb1"],
  );
});

test("yesterday's best call stays empty when no humans called", async () => {
  const reveal = await readYesterdayBestCall(new Date("2027-01-20T10:00:00Z"));
  assert.equal(reveal.status, "empty");
  assert.equal(reveal.best, null);
  assert.equal(reveal.humanCallers, 0);
});
