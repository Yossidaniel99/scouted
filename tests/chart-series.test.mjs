import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { downsampleChartSeries, readChartSeries } = await import(
  "../src/lib/chart-series.ts"
);
const { mergeQuoteHistory } = await import("../src/lib/quote-change.ts");
const { shrinkStoredReconstruction } = await import("../src/lib/reconstruction-slim.ts");

function dateAgo(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

test("downsampled series ends on the current price and keeps the dashed/solid split", async () => {
  await sql(
    `insert into players (
      id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, current_price, prev_price, price_valued, search_text
    ) values ('charted', 3300, 'Chart Test', 'CH', 'CH', '2000-07-21', 26, 'Norway', '',
      'ST', 'FW', 'Manchester City', 'MCI', '#6CABDD', 39, 'Premier League',
      true, 20, 19.5, true, 'chart test')`,
  );

  const points = [];
  for (let i = 80; i >= 3; i -= 1) {
    const price = 10 + (80 - i) * 0.05;
    await sql(
      "insert into price_reconstruction (player_id, price_date, price, change_pct) values ('charted', $1::date, $2, 0)",
      [dateAgo(i), Math.round(price * 10000) / 10000],
    );
    points.push({
      date: dateAgo(i),
      price: Math.round(price * 10000) / 10000,
      origin: "model_reconstruction",
    });
  }
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values ('charted', $1::date, 19.5, 0, '{"reset":{}}'::jsonb, 'reset'),
            ('charted', $2::date, 20, 2.56, '{}'::jsonb, 'daily')`,
    [dateAgo(2), dateAgo(0)],
  );
  points.push(
    { date: dateAgo(2), price: 19.5, origin: "reset", factors: { reset: {} } },
    { date: dateAgo(0), price: 20, origin: "daily" },
  );

  const before = await sql("select count(*)::int as n from price_reconstruction where player_id='charted'");
  await shrinkStoredReconstruction();
  const afterRows = await sql(
    "select price_date::text as date from price_reconstruction where player_id='charted' order by price_date",
  );
  assert.ok(afterRows.length < Number(before[0].n));
  const lastDaily = dateAgo(3);
  const cutoff = (() => {
    const d = new Date(`${lastDaily}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 35);
    return d.toISOString().slice(0, 10);
  })();
  const older = afterRows.filter((row) => row.date < cutoff);
  const weeks = new Set(older.map((row) => row.date));
  assert.equal(weeks.size, older.length);

  const js = downsampleChartSeries(points);
  assert.equal(js[js.length - 1].price, 20);
  assert.equal(js[js.length - 1].date, dateAgo(0));
  assert.ok(js.some((point) => point.origin === "model_reconstruction"));
  assert.ok(js.some((point) => point.origin !== "model_reconstruction"));
  const lastRecon = [...js].reverse().find((point) => point.origin === "model_reconstruction");
  const firstLive = js.find((point) => point.origin !== "model_reconstruction");
  assert.ok(lastRecon);
  assert.ok(firstLive);
  assert.ok(lastRecon.date < firstLive.date);

  const stored = await readChartSeries("charted");
  assert.equal(stored[stored.length - 1].price, 20);
  assert.equal(Number((await sql("select current_price from players where id='charted'"))[0].current_price), 20);
  assert.ok(stored.some((point) => point.origin === "model_reconstruction"));
  assert.ok(stored.some((point) => point.origin !== "model_reconstruction"));
  assert.ok(stored.some((point) => point.grain === "weekly"));
  assert.ok(stored.some((point) => point.grain === "daily"));
  const merged = mergeQuoteHistory(
    points.filter((point) => point.origin !== "model_reconstruction"),
    points.filter((point) => point.origin === "model_reconstruction"),
  );
  assert.equal(stored[stored.length - 1].price, merged[merged.length - 1].price);
});
