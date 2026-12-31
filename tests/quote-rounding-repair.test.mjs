import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { repairOverCapDailyMoves, repairDisplayedQuotesFromHistory, correctedRoundingPrice } = await import("../src/lib/quote-repair.ts");
const { stepDailyPrice } = await import("../src/lib/valuation.ts");
const { dayKeyInZone } = await import("../src/lib/day-key.ts");

async function insertPlayer(input) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      target_price, season_minutes, recent_avg_rating, recent_games_count, recent_minutes, form_rank_ok,
      week_change_pct, change_pct
    ) values (
      $1, $2, $2, 'RC', $3, 'Spain', '',
      $4, $4, 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, $5, $5, $2, $5,
      $6, $7, $8, $9, $10, $11,
      $12, 0
    )
    on conflict (id) do nothing`,
    [
      input.id,
      input.id,
      input.age,
      input.pos,
      input.price,
      input.target ?? input.price,
      input.minutes ?? 0,
      input.rating ?? null,
      input.games ?? 0,
      input.recentMinutes ?? 0,
      input.formOk ?? false,
      input.week ?? 0,
    ],
  );
}


test("repairs only rounding overshoots atomically and idempotently", async () => {
  const cases = [
    { id: "up", prev: 1.09, last: 1.16, expected: 1.15 },
    { id: "down", prev: 1.09, last: 1.02, expected: 1.03 },
    { id: "normal", prev: 1.09, last: 1.12, expected: 1.12 },
    { id: "large-up", prev: 1.09, last: 2.5, expected: 2.5 },
    { id: "large-down", prev: 10, last: 5, expected: 5 },
    { id: "reset", prev: 1.09, last: 1.16, expected: 1.16, origin: "reset" },
    { id: "factor-reset", prev: 1.09, last: 1.16, expected: 1.16, factors: { reset: { resetPrice: 1.16 } } },
    { id: "backfill", prev: 1.09, last: 1.16, expected: 1.16, origin: "backfill" },
    { id: "mismatch", prev: 1.09, last: 1.16, expected: 1.16, current: 3 },
  ];
  for (const c of cases) {
    await insertPlayer({ id: c.id, age: 25, pos: "FW", price: c.current ?? c.last });
    await sql(
      `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
       values ($1, '2026-12-30', $2, 0, '{}'::jsonb, 'reset'),
              ($1, '2026-12-31', $3, 0, $4::jsonb, $5)`,
      [c.id, c.prev, c.last, JSON.stringify(c.factors ?? {}), c.origin ?? "daily"],
    );
  }
  await sql("insert into users (nickname, nickname_normalized, cash) values ('RepairTest', 'repairtest', 100)");
  const [user] = await sql("select id from users where nickname_normalized = 'repairtest'");
  await sql("insert into holdings (user_id, player_id, shares, avg_cost) values ($1, 'up', 2, 1.16)", [user.id]);
  await sql("insert into trades (user_id, player_id, side, shares, price, total) values ($1, 'up', 'buy', 2, 1.16, 2.32)", [user.id]);

  const ledger = async () => ({
    users: await sql("select * from users order by id"),
    holdings: await sql("select * from holdings order by user_id, player_id"),
    trades: await sql("select * from trades order by id"),
  });
  const beforeLedger = await ledger();
  const beforeHistory = await sql("select player_id, price_date::text, price, origin, factors from price_history order by player_id, price_date");

  assert.equal(await repairOverCapDailyMoves(), 2);
  for (const c of cases) {
    const [p] = await sql("select current_price, change_pct, week_change_pct, spark from players where id = $1", [c.id]);
    const [h] = await sql("select price from price_history where player_id = $1 and price_date = '2026-12-31'", [c.id]);
    assert.equal(Number(h.price), c.expected, c.id);
    assert.equal(Number(p.current_price), c.current ?? c.expected, c.id);
    if (c.id === "up" || c.id === "down") {
      assert.ok(Math.abs(Number(p.change_pct)) <= 6);
      assert.equal(Number(p.week_change_pct), Number(p.change_pct));
      assert.deepEqual(typeof p.spark === "string" ? JSON.parse(p.spark) : p.spark, [c.prev, c.expected]);
    }
  }
  const afterHistory = await sql("select player_id, price_date::text, price, origin, factors from price_history order by player_id, price_date");
  assert.equal(afterHistory.length, beforeHistory.length);
  for (let i = 0; i < beforeHistory.length; i++) {
    const a = beforeHistory[i];
    const b = afterHistory[i];
    if ((a.player_id === "up" || a.player_id === "down") && String(a.price_date).slice(0, 10) === "2026-12-31") continue;
    assert.deepEqual(b, a);
  }
  assert.equal(await repairOverCapDailyMoves(), 0);
  await repairDisplayedQuotesFromHistory();
  assert.equal(await repairOverCapDailyMoves(), 0);
  assert.deepEqual(await ledger(), beforeLedger);
});

test("daily pricing stays within the cap across low and high prices", () => {
  for (let cents = 50; cents <= 3000; cents++) {
    const prev = cents / 100;
    for (const target of [0.5, prev * 2]) {
      const next = stepDailyPrice(prev, target).dailyPrice;
      assert.ok(next <= prev * 1.06 + 1e-9, prev + " -> " + next);
      assert.ok(next >= prev * 0.94 - 1e-9, prev + " -> " + next);
    }
    const oldUp = Math.round(prev * 1.06 * 100) / 100;
    if (oldUp > prev * 1.06 + 1e-9) {
      assert.equal(correctedRoundingPrice(prev, oldUp), stepDailyPrice(prev, prev * 2).dailyPrice, "up " + prev);
    }
  }
  assert.equal(dayKeyInZone(new Date("2026-12-31T22:30:00Z")), "2027-01-01");
});
