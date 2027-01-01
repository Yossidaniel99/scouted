import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { readStarterPicks, userTradeCount } = await import("../src/lib/starter-picks.ts");
const { readHeaderSnapshot } = await import("../src/lib/header-snapshot.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");

test("starter picks prefer active, available, minute-tested football players", async () => {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      change_pct, season_minutes, injured
    ) values
      ('startcheap', 'Cheap', 'Cheap', 'CH', 22, 'Spain', '', 'FW', 'FW', 'Test FC', 'TST', '#333', 39, 'Premier League', true, false, true, false, 8, 8, 'cheap', 8, 0, 400, false),
      ('starthurt', 'Hurt', 'Hurt', 'HU', 22, 'Spain', '', 'FW', 'FW', 'Test FC', 'TST', '#333', 39, 'Premier League', true, false, true, false, 9, 9, 'hurt', 9, 0, 500, true),
      ('startidle', 'Idle', 'Idle', 'ID', 22, 'Spain', '', 'FW', 'FW', 'Test FC', 'TST', '#333', 39, 'Premier League', true, false, true, false, 7, 7, 'idle', 7, 0, 20, false)
    on conflict (id) do nothing`,
  );
  const picks = await readStarterPicks(8);
  assert.equal(picks.some((pick) => pick.id === "starthurt"), false);
  assert.equal(picks.some((pick) => pick.id === "startidle"), false);
});

test("header snapshot reports cash plus holdings and a day change", async () => {
  const users = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest, portfolio_value)
     values ('headersnap', 'headersnap', 'headersnap', 'headersnap', $1, false, false, true, $1)
     returning id`,
    [STARTING_CASH],
  );
  const snap = await readHeaderSnapshot(Number(users[0].id));
  assert.equal(snap.cash, STARTING_CASH);
  assert.equal(snap.portfolioValue, STARTING_CASH);
  assert.equal(await userTradeCount(Number(users[0].id)), 0);
});
