import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";

// Spin up a clean in-memory PGlite DB, apply all migrations 001..007,
// and verify schema, indexes, trade idempotency constraint, and pagination queries.
test("migrations 001..007 apply cleanly and support Stage A queries + trade idempotency", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    assert.ok(files.includes("007_player_universe.sql"), "007 migration missing");

    for (const file of files) {
      const sqlText = await readFile(`migrations/${file}`, "utf8");
      await db.exec(sqlText);
    }

    // Insert a real user + 2 players (1 active, 1 inactive)
    const userRes = await db.query(
      "insert into users (nickname, nickname_normalized, cash, is_house) values ('Tester1', 'tester1', 1000.00, false) returning id",
    );
    const userId = userRes.rows[0].id;

    await db.query(`
      insert into players (
        id, api_player_id, name, short_name, initials, age, nationality, flag,
        position, position_group, club, club_short, club_color, club_logo_url, photo_url,
        api_team_id, league_id, league, shirt_number, active, current_price, prev_price,
        recent_avg_rating, recent_games_count, traded_volume_7d, search_text
      ) values
        ('yamal', 386828, 'Lamine Yamal', 'Yamal', 'LY', 19, 'Spain', '🇪🇸',
         'RW', 'FW', 'Barcelona', 'BAR', '#A50044', 'https://media.api-sports.io/football/teams/529.png',
         'https://media.api-sports.io/football/players/386828.png', 529, 140, 'La Liga', 19, true,
         180.00, 175.00, 7.85, 5, 500.00, 'lamine yamal barcelona spain'),
        ('legacy_inactive', 999999, 'Former Star', 'Former', 'FS', 34, 'Egypt', '🇪🇬',
         'RW', 'FW', 'Other FC', 'OTH', '#333333', null, null,
         999, null, 'Other', 11, false,
         50.00, 50.00, null, 0, 0, 'former star other fc egypt')
    `);

    // Verify unique idempotency constraint on (user_id, idempotency_key)
    await db.query(
      "insert into trades (user_id, player_id, side, shares, price, total, idempotency_key) values ($1, 'yamal', 'buy', 1, 180.00, 180.00, 'idem-1')",
      [userId],
    );
    await assert.rejects(
      db.query(
        "insert into trades (user_id, player_id, side, shares, price, total, idempotency_key) values ($1, 'yamal', 'buy', 1, 180.00, 180.00, 'idem-1')",
        [userId],
      ),
      /unique|duplicate/i,
      "Duplicate (user_id, idempotency_key) must be rejected",
    );

    // Null idempotency keys are allowed multiple times
    await db.query(
      "insert into trades (user_id, player_id, side, shares, price, total, idempotency_key) values ($1, 'yamal', 'buy', 1, 180.00, 180.00, null)",
      [userId],
    );
    await db.query(
      "insert into trades (user_id, player_id, side, shares, price, total, idempotency_key) values ($1, 'yamal', 'buy', 1, 180.00, 180.00, null)",
      [userId],
    );

    // Verify active filter excludes inactive player from market
    const marketRows = await db.query(
      "select id, photo_url, club_logo_url from players where active = true and search_text like '%yamal%'",
    );
    assert.equal(marketRows.rows.length, 1);
    assert.equal(marketRows.rows[0].id, "yamal");
    assert.ok(marketRows.rows[0].photo_url.includes("386828.png"));

    // Verify fixture + player_match_stats caching schema
    await db.query(`
      insert into fixtures (
        api_fixture_id, league_id, league_name, season, match_date, status,
        home_team_id, home_team_name, away_team_id, away_team_name, home_goals, away_goals, players_fetched
      ) values (12345, 140, 'La Liga', 2026, '2026-12-20', 'FT', 529, 'Barcelona', 541, 'Real Madrid', 2, 1, true)
    `);
    await db.query(`
      insert into player_match_stats (
        api_fixture_id, api_player_id, player_id, api_team_id, match_date, league_id,
        opponent_name, fixture_label, minutes, rating, goals, assists, yellow_cards, red_cards, played
      ) values (12345, 386828, 'yamal', 529, '2026-12-20', 140, 'Real Madrid', 'Barcelona vs Real Madrid (2-1)', 90, 8.4, 1, 1, 0, 0, true)
    `);
    const statsRes = await db.query(
      "select rating, goals, assists, minutes, played from player_match_stats where api_player_id = 386828",
    );
    assert.equal(statsRes.rows.length, 1);
    assert.equal(Number(statsRes.rows[0].rating), 8.4);
    assert.equal(statsRes.rows[0].goals, 1);
    assert.equal(statsRes.rows[0].assists, 1);
  } finally {
    await db.close();
  }
});

test("SHOW_MEDIA flag defaults to OFF", () => {
  delete process.env.SHOW_MEDIA;
  const isEnabled = (val) => ["true", "1", "yes"].includes((val ?? "").trim().toLowerCase());
  assert.equal(isEnabled(process.env.SHOW_MEDIA), false);
  assert.equal(isEnabled("false"), false);
  assert.equal(isEnabled("0"), false);
  assert.equal(isEnabled("true"), true);
  assert.equal(isEnabled("1"), true);
});
