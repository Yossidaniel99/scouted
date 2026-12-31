import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { historyChangeFields, refreshHistoryChangeFields } = await import(
  "../src/lib/history-changes.ts"
);
const { displayedQuoteFromHistory, mergeQuoteHistory } = await import(
  "../src/lib/quote-change.ts"
);
const { loadMergedQuoteHistory } = await import("../src/lib/price-reconstruction-store.ts");

function dateAgo(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

test("SQL aggregations match the previous JS history results", async () => {
  await sql(
    `insert into players (
      id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, current_price, prev_price, price_valued, search_text
    ) values ('sqlagg', 4400, 'SQL Agg', 'SA', 'SA', '2000-07-21', 26, 'Norway', '',
      'ST', 'FW', 'Manchester City', 'MCI', '#6CABDD', 39, 'Premier League',
      true, 12, 11.8, true, 'sql agg')`,
  );
  for (let i = 45; i >= 2; i -= 1) {
    const price = 10 + (45 - i) * 0.01;
    await sql(
      "insert into price_reconstruction (player_id, price_date, price, change_pct) values ('sqlagg', $1::date, $2, 0)",
      [dateAgo(i), Math.round(price * 10000) / 10000],
    );
  }
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values ('sqlagg', $1::date, 11.8, 0, '{"reset":{}}'::jsonb, 'reset'),
            ('sqlagg', $2::date, 12, 1.69, '{}'::jsonb, 'daily')`,
    [dateAgo(1), dateAgo(0)],
  );

  const merged = await loadMergedQuoteHistory("sqlagg");
  const expectedFields = historyChangeFields(merged);
  const expectedQuote = displayedQuoteFromHistory(merged);
  const beforePrice = await sql(
    "select price_date::text as price_date, price from price_history where player_id='sqlagg' order by price_date",
  );

  await refreshHistoryChangeFields("sqlagg");

  const [row] = await sql(
    `select current_price, prev_price, change_pct, week_change_pct, spark,
            change_7d_pct, change_7d_from::text as f, change_7d_to::text as t,
            change_7d_days, change_30d_pct
     from players where id='sqlagg'`,
  );
  assert.equal(Number(row.change_7d_pct), expectedFields.change7dPct);
  assert.equal(row.f, expectedFields.change7dFrom);
  assert.equal(row.t, expectedFields.change7dTo);
  assert.equal(Number(row.change_7d_days), expectedFields.change7dDays);
  assert.equal(Number(row.change_30d_pct), expectedFields.change30dPct);
  assert.equal(Number(row.week_change_pct), expectedQuote.weekChangePct);
  assert.equal(Number(row.change_pct), expectedQuote.changePct);
  assert.equal(Number(row.prev_price), expectedQuote.prevPrice);
  assert.deepEqual(
    (Array.isArray(row.spark) ? row.spark : JSON.parse(row.spark)).map(Number),
    expectedQuote.spark,
  );
  assert.equal(Number(row.current_price), 12);

  const afterPrice = await sql(
    "select price_date::text as price_date, price from price_history where player_id='sqlagg' order by price_date",
  );
  assert.deepEqual(afterPrice, beforePrice);

  const chart = mergeQuoteHistory(
    merged.filter((point) => point.origin !== "model_reconstruction"),
    merged.filter((point) => point.origin === "model_reconstruction"),
  );
  assert.equal(chart[chart.length - 1].price, 12);
});
