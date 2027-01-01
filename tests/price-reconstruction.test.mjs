import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");

const {
  reconstructDailySeries,
  seriesRespectsDailyCap,
  exceedsDailyCap,
  reconstructionWindow,
} = await import("../src/lib/price-reconstruction.ts");
const { stepDailyPrice } = await import("../src/lib/valuation.ts");
const {
  displayedQuoteFromHistory,
  mergeQuoteHistory,
  sharePriceChartSeries,
} = await import("../src/lib/quote-change.ts");
const { riserWindowFromHistory } = await import("../src/lib/recommendations.ts");
const {
  estimateReconstructionBackfill,
  reconstructionBackfillBudget,
} = await import("../src/lib/price-reconstruction-budget.ts");

function day(date, overrides = {}) {
  return {
    date,
    modelInput: {
      age: 24,
      positionGroup: "FW",
      leagueId: 39,
      standingRank: 4,
      leagueTeamCount: 20,
      teamPlayed: 20,
      teamPoints: 38,
      seasonMinutes: 1400,
      seasonRating: 7.2,
      seasonGoals: 10,
      seasonAssists: 4,
      recentAvgRating: 7.3,
      recentGamesCount: 5,
      recentMinutes: 420,
      ...overrides.modelInput,
    },
    recentForm: {
      gamesPlayed: 5,
      avgRating: 7.3,
      totalMinutes: 420,
      goals: 3,
      assists: 1,
      yellowCards: 0,
      redCards: 0,
      ...overrides.recentForm,
    },
    newsItems: [],
  };
}

test("reconstruction respects the ±6% daily cap and the rounding fix", () => {
  const days = [];
  for (let i = 0; i < 20; i += 1) {
    const date = `2026-12-${String(i + 1).padStart(2, "0")}`;
    days.push(
      day(date, {
        modelInput: {
          seasonGoals: i < 10 ? 2 : 18,
          seasonRating: i < 10 ? 6.6 : 7.8,
        },
      }),
    );
  }
  const result = reconstructDailySeries({ days, joinPrice: 40, joinDate: "2026-12-21" });
  assert.ok(result.points.length === 20);
  assert.equal(seriesRespectsDailyCap(result.points), true);
  for (let i = 1; i < result.points.length; i += 1) {
    const prev = result.points[i - 1].price;
    const next = result.points[i].price;
    // Rescaled points keep 4 decimals; the capped step must still land on the same price.
    const stepped = stepDailyPrice(prev, next, { legacy: true });
    assert.ok(Math.abs(stepped.dailyPrice - next) <= 0.0101, `${prev} -> ${next}, stepped ${stepped.dailyPrice}`);
  }
});

test("large join gap is reconciled by one level rescale, with no slide near the join", () => {
  const days = [];
  for (let i = 0; i < 120; i += 1) {
    const date = new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10);
    days.push(
      day(date, {
        modelInput: {
          seasonGoals: 4 + (i % 7),
          seasonRating: 6.9 + (i % 5) * 0.1,
          recentAvgRating: 6.8 + (i % 4) * 0.15,
        },
      }),
    );
  }
  const raw = reconstructDailySeries({ days });
  const rawLast = raw.points[raw.points.length - 1].price;
  // Author's sample: a forward replay near 130 joining a live price near 85.
  const live = rawLast * (85 / 130);
  const joined = reconstructDailySeries({ days, joinPrice: live, joinDate: "2026-11-29" });
  assert.equal(joined.anchored, true);
  assert.ok(Math.abs(joined.joinFactor - 85 / 130) < 1e-9);
  const last = joined.points[joined.points.length - 1].price;
  assert.ok(Math.abs(last - Math.round(live * 100) / 100) < 0.011);
  assert.equal(exceedsDailyCap(last, live), false);
  // Shape preserved: every adjusted daily % matches the raw daily % within rounding.
  for (let i = 1; i < raw.points.length; i += 1) {
    const rawMove = raw.points[i].price / raw.points[i - 1].price - 1;
    const adjMove = joined.points[i].price / joined.points[i - 1].price - 1;
    assert.ok(Math.abs(rawMove - adjMove) < 0.003, `day ${i}: ${rawMove} vs ${adjMove}`);
  }
  // The last 30 days carry no extra drift compared with the first 30 days.
  const drift = (pts, a, b) => pts[b].price / pts[a].price;
  const n = raw.points.length;
  assert.ok(Math.abs(drift(joined.points, n - 31, n - 1) - drift(raw.points, n - 31, n - 1)) < 0.005);
  // Level ratios between distant days are unchanged.
  assert.ok(Math.abs(joined.points[0].price / last - raw.points[0].price / rawLast) < 0.005);
});

test("join anchors a cliff so the last reconstructed day leads into the live price", () => {
  const days = [day("2026-12-27"), day("2026-12-28"), day("2026-12-29")];
  const raw = reconstructDailySeries({ days });
  const live = raw.points[raw.points.length - 1].price * 1.4;
  const joined = reconstructDailySeries({
    days,
    joinPrice: live,
    joinDate: "2026-12-30",
  });
  assert.equal(joined.anchored, true);
  const last = joined.points[joined.points.length - 1].price;
  assert.equal(exceedsDailyCap(last, live), false);
  assert.equal(seriesRespectsDailyCap(joined.points), true);
});

test("missing inputs are carried by the caller; the replay itself does not invent noise", () => {
  const first = reconstructDailySeries({
    days: [day("2026-12-01"), day("2026-12-02"), day("2026-12-03")],
  });
  const second = reconstructDailySeries({
    days: [day("2026-12-01"), day("2026-12-02"), day("2026-12-03")],
  });
  assert.deepEqual(
    first.points.map((point) => point.price),
    second.points.map((point) => point.price),
  );
});

test("charts plot reconstruction continuously and still ignore old-model pre-reset prices", () => {
  const series = sharePriceChartSeries([
    { date: "2026-12-20", price: 80, origin: "daily" },
    { date: "2026-12-28", price: 41.2, origin: "model_reconstruction" },
    { date: "2026-12-29", price: 42.0, origin: "model_reconstruction" },
    { date: "2026-12-30", price: 42.4, origin: "reset" },
    { date: "2026-12-31", price: 43.1, origin: "daily" },
  ]);
  assert.deepEqual(series.values, [41.2, 42.0, 42.4, 43.1]);
  assert.equal(series.values.includes(80), false);
  assert.equal(series.reconstructionUntil, "2026-12-29");
  const quote = displayedQuoteFromHistory([
    { date: "2026-12-28", price: 41.2, origin: "model_reconstruction" },
    { date: "2026-12-29", price: 42.0, origin: "model_reconstruction" },
    { date: "2026-12-30", price: 42.4, origin: "reset" },
    { date: "2026-12-31", price: 43.1, origin: "daily" },
  ]);
  assert.equal(quote.changePct, 1.65);
  assert.ok(quote.spark[0] === 41.2);
  assert.equal(quote.weekChangePct > 0, true);
});

test("biggest risers can use reconstructed history and still skip a bare reset", () => {
  const resetOnly = riserWindowFromHistory([
    { date: "2026-12-30", price: 1.09, origin: "reset" },
    { date: "2026-12-31", price: 1.15, origin: "daily" },
  ]);
  assert.ok(resetOnly);
  assert.equal(resetOnly.fromDate, "2026-12-30");

  const withRecon = riserWindowFromHistory(
    mergeQuoteHistory(
      [
        { date: "2026-12-30", price: 50, origin: "reset" },
        { date: "2026-12-31", price: 51, origin: "daily" },
      ],
      [
        { date: "2026-12-24", price: 46, origin: "model_reconstruction" },
        { date: "2026-12-25", price: 47, origin: "model_reconstruction" },
        { date: "2026-12-26", price: 48, origin: "model_reconstruction" },
        { date: "2026-12-27", price: 48.5, origin: "model_reconstruction" },
        { date: "2026-12-28", price: 49, origin: "model_reconstruction" },
        { date: "2026-12-29", price: 49.5, origin: "model_reconstruction" },
      ],
    ),
  );
  assert.ok(withRecon);
  assert.equal(withRecon.fromDate <= "2026-12-26", true);
  assert.equal(withRecon.changePct > 0, true);
});

test("reconstruction budget keeps the operations reserve", () => {
  assert.equal(reconstructionBackfillBudget(1000, 800), 200);
  assert.equal(reconstructionBackfillBudget(800, 800), 0);
  const previous = process.env.API_FOOTBALL_DAILY_CAP;
  process.env.API_FOOTBALL_DAILY_CAP = "70000";
  const estimate = estimateReconstructionBackfill({
    leagueCount: 9,
    seasons: 2,
    finishedFixturesNeeded: 3900,
    alreadyFetchedFixtures: 776,
  });
  assert.equal(estimate.fixtureListCalls, 18);
  assert.equal(estimate.fixturePlayerCalls, 3124);
  assert.ok(estimate.totalRequests < 4000);
  assert.equal(estimate.daysNeeded, 1);
  if (previous == null) delete process.env.API_FOOTBALL_DAILY_CAP;
  else process.env.API_FOOTBALL_DAILY_CAP = previous;
});

test("rebuild finishes pending players before same-day match rows requeue them", () => {
  const backfill = readFileSync(new URL("../src/lib/price-reconstruction-backfill.ts", import.meta.url), "utf8");
  const store = readFileSync(new URL("../src/lib/price-reconstruction-store.ts", import.meta.url), "utf8");
  assert.match(backfill, /rebuild\.pending === 0 && rebuild\.error === 0/);
  assert.match(store, /order by s\.updated_at asc, p\.current_price desc/);
  assert.match(store, /m\.match_date > coalesce\(\(s\.updated_at at time zone 'UTC'\)::date/);
});

test("reconstruction window covers about 12 months and ends the day before as-of", () => {
  const window = reconstructionWindow("2026-12-30");
  assert.equal(window.end, "2026-12-29");
  assert.equal(window.start, "2025-12-30");
});

test("reconstruction never overwrites live price rows and is idempotent", async () => {
  await sql(
    `insert into players (
      id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, current_price, prev_price, price_valued, search_text
    ) values (
      'haaland', 1100, 'Haaland', 'Haaland', 'EH', '2000-07-21', 26, 'Norway', '',
      'ST', 'FW', 'Manchester City', 'MCI', '#6CABDD', 39, 'Premier League',
      true, 171.17, 171.17, true, 'haaland'
    )
    on conflict (id) do nothing`,
  );
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values
       ('haaland', '2026-12-30', 171.17, 0, '{"reset":{"date":"2026-12-30"}}'::jsonb, 'reset'),
       ('haaland', '2026-12-31', 171.17, 0, '{}'::jsonb, 'daily')
     on conflict (player_id, price_date) do nothing`,
  );
  await sql(
    `insert into fixtures (
       api_fixture_id, league_id, league_name, season, match_date, status,
       home_team_id, home_team_name, away_team_id, away_team_name, home_goals, away_goals, players_fetched
     ) values
       (1, 39, 'Premier League', 2026, '2026-12-20', 'FT', 50, 'Manchester City', 40, 'Liverpool', 2, 1, true),
       (2, 39, 'Premier League', 2026, '2026-12-27', 'FT', 50, 'Manchester City', 42, 'Arsenal', 1, 1, true)
     on conflict (api_fixture_id) do nothing`,
  );
  await sql(
    `insert into player_match_stats (
       api_fixture_id, api_player_id, player_id, api_team_id, match_date, league_id,
       opponent_name, fixture_label, minutes, rating, goals, assists, yellow_cards, red_cards, played
     ) values
       (1, 1100, 'haaland', 50, '2026-12-20', 39, 'Liverpool', 'City vs Liverpool', 90, 8.1, 2, 0, 0, 0, true),
       (2, 1100, 'haaland', 50, '2026-12-27', 39, 'Arsenal', 'City vs Arsenal', 90, 7.4, 1, 0, 0, 0, true)
     on conflict (api_fixture_id, api_player_id) do nothing`,
  );
  await sql(
    `insert into player_career_season_stats (
       api_player_id, season, league_id, team_id, minutes, rating, goals, assists, team_played
     ) values
       (1100, 2025, 39, 50, 2800, 7.4, 27, 5, 34),
       (1100, 2024, 39, 50, 2500, 7.3, 22, 3, 31)
     on conflict (api_player_id, season, league_id, team_id) do nothing`,
  );

  const { reconstructPlayerFromStoredData } = await import("../src/lib/price-reconstruction-store.ts");
  const first = await reconstructPlayerFromStoredData("haaland");
  assert.ok(first.points > 0);

  const live = await sql(
    "select price_date::text as price_date, price, origin from price_history where player_id = 'haaland' order by price_date",
  );
  assert.equal(live.length, 2);
  assert.equal(Number(live[0].price), 171.17);
  assert.equal(live[0].origin, "reset");
  assert.equal(Number(live[1].price), 171.17);

  const player = await sql("select current_price from players where id = 'haaland'");
  assert.equal(Number(player[0].current_price), 171.17);

  const recon = await sql(
    "select price_date::text as price_date, price from price_reconstruction where player_id = 'haaland' order by price_date",
  );
  assert.ok(recon.length > 0);
  assert.equal(recon.every((row) => String(row.price_date).slice(0, 10) < "2026-12-30"), true);
  const last = Number(recon[recon.length - 1].price);
  assert.equal(exceedsDailyCap(last, 171.17), false);

  const second = await reconstructPlayerFromStoredData("haaland");
  assert.equal(second.points, first.points);
  const reconAgain = await sql(
    "select count(*)::int as n from price_reconstruction where player_id = 'haaland'",
  );
  assert.equal(Number(reconAgain[0].n), recon.length);
  const liveAgain = await sql(
    "select price, origin from price_history where player_id = 'haaland' order by price_date",
  );
  assert.equal(liveAgain[0].origin, "reset");
  assert.equal(Number(liveAgain[1].price), 171.17);
});
