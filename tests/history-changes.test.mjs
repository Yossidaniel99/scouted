import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { historyChangeFields, refreshHistoryChangeFields } = await import("../src/lib/history-changes.ts");

function dateAgo(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

test("precomputed changes match history and leave live prices untouched", async () => {
  await sql(
    `insert into players (
      id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, current_price, prev_price, price_valued, search_text
    ) values ('chg', 2200, 'Change Test', 'CT', 'CT', '2000-07-21', 26, 'Norway', '',
      'ST', 'FW', 'Manchester City', 'MCI', '#6CABDD', 39, 'Premier League',
      true, 12, 11.8, true, 'change test')`,
  );
  const points = [];
  for (let i = 45; i >= 2; i -= 1) {
    const price = 10 + (45 - i) * 0.01;
    await sql(
      "insert into price_reconstruction (player_id, price_date, price, change_pct) values ('chg', $1::date, $2, 0)",
      [dateAgo(i), Math.round(price * 10000) / 10000],
    );
  }
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values ('chg', $1::date, 11.8, 0, '{"reset":{}}'::jsonb, 'reset'),
            ('chg', $2::date, 12, 1.69, '{}'::jsonb, 'daily')`,
    [dateAgo(1), dateAgo(0)],
  );
  for (const r of await sql(
    "select price_date::text as date, price, 'model_reconstruction' as origin from price_reconstruction where player_id='chg' order by price_date",
  )) points.push({ date: r.date, price: Number(r.price), origin: r.origin });
  for (const r of await sql(
    "select price_date::text as date, price, origin, factors from price_history where player_id='chg' order by price_date",
  )) points.push({ date: r.date, price: Number(r.price), origin: r.origin, factors: r.factors });

  const expected = historyChangeFields(points);
  const before = await sql("select price_date::text, price, origin from price_history where player_id='chg' order by price_date");
  await refreshHistoryChangeFields();

  const [row] = await sql(
    `select current_price, prev_price, change_7d_pct, change_7d_from::text as f,
            change_7d_to::text as t, change_7d_days, change_30d_pct
     from players where id='chg'`,
  );
  assert.equal(Number(row.change_7d_pct), expected.change7dPct);
  assert.equal(row.f, expected.change7dFrom);
  assert.equal(row.t, dateAgo(0));
  assert.equal(Number(row.change_7d_days), expected.change7dDays);
  assert.equal(Number(row.change_30d_pct), expected.change30dPct);
  assert.equal(Number(row.current_price), 12);
  assert.equal(Number(row.prev_price), 11.8);

  await refreshHistoryChangeFields();
  const after = await sql("select price_date::text, price, origin from price_history where player_id='chg' order by price_date");
  assert.deepEqual(after, before);
});

test("batched quote repair preserves displayed history from the last 14 merged points", async () => {
  const { repairDisplayedQuotesFromHistory } = await import("../src/lib/quote-repair.ts");
  const { loadMergedQuoteHistory } = await import("../src/lib/price-reconstruction-store.ts");
  const { displayedQuoteFromHistory } = await import("../src/lib/quote-change.ts");
  const expected = displayedQuoteFromHistory(await loadMergedQuoteHistory("chg"));
  const count = await repairDisplayedQuotesFromHistory();
  assert.ok(count >= 1);
  const [row] = await sql("select current_price, prev_price, change_pct, week_change_pct, spark from players where id='chg'");
  assert.equal(Number(row.current_price), 12);
  assert.equal(Number(row.week_change_pct), expected.weekChangePct);
  assert.equal(Number(row.change_pct), expected.changePct);
  assert.deepEqual(row.spark, expected.spark);
  assert.equal(row.spark.length, 14);
});
