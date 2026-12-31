import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import {
  EXTRA_LEAGUES,
  TOP_5_LEAGUES,
  universeLabel,
  visibleLeagues,
} from "../src/lib/club-meta.ts";
import { extraLeaguesEnabled } from "../src/lib/extra-leagues-flag.ts";
import {
  europeanSeasonYear,
  heuristicSeasonYear,
  pickSeasonFromApi,
} from "../src/lib/league-season.ts";
import { setCalibratedLeagueStrengths } from "../src/lib/valuation.ts";
import {
  fitLeagueStrength,
  lastCompletedSeasonBefore,
  samplePriceTable,
  shrinkStrength,
} from "../src/lib/league-calibration.ts";
import { computeExchangeXIValue, leagueStrengthFor } from "../src/lib/valuation.ts";

test("extra leagues stay out of the visible universe unless the flag is on", () => {
  assert.equal(extraLeaguesEnabled(), false);
  assert.equal(visibleLeagues(false).length, 5);
  assert.equal(visibleLeagues(true).length, 9);
  assert.equal(universeLabel(false), "Top 5 European leagues");
  assert.equal(
    universeLabel(true),
    "9 leagues: top 5 + Portugal, Netherlands, Belgium, English Championship",
  );
  assert.deepEqual(
    EXTRA_LEAGUES.map((league) => league.id).sort((a, b) => a - b),
    [40, 88, 94, 144],
  );
  assert.equal(EXTRA_LEAGUES.some((league) => league.id === 253), false);
  assert.equal(TOP_5_LEAGUES.length, 5);
});

test("synced leagues use the European season calendar", () => {
  const championship = EXTRA_LEAGUES.find((league) => league.id === 40);
  assert.equal(heuristicSeasonYear(championship, new Date("2026-12-30T12:00:00Z")), 2026);
  assert.equal(heuristicSeasonYear(championship, new Date("2027-02-19T12:00:00Z")), 2026);
});

test("European leagues stay on the 2026-27 season through December 2026", () => {
  assert.equal(europeanSeasonYear(new Date("2026-12-30T12:00:00Z")), 2026);
  assert.equal(europeanSeasonYear(new Date("2027-06-30T12:00:00Z")), 2026);
  assert.equal(europeanSeasonYear(new Date("2027-07-01T12:00:00Z")), 2027);
});

test("API season picker ignores a future current season that has not started", () => {
  const picked = pickSeasonFromApi(
    [
      { year: 2026, start: "2026-08-07", end: "2027-05-16", current: false },
      { year: 2027, start: "2027-08-06", end: "2028-05-15", current: true },
    ],
    "2026-12-30",
    2026,
  );
  assert.equal(picked?.season, 2026);
});

test("point-in-time season uses the last completed season before the transfer", () => {
  assert.equal(lastCompletedSeasonBefore("2024-07-15", "european"), 2023);
  assert.equal(lastCompletedSeasonBefore("2025-01-15", "european"), 2023);
  assert.equal(lastCompletedSeasonBefore("2025-06-15", "european"), 2024);
  assert.equal(lastCompletedSeasonBefore("2024-07-15", "calendar"), 2023);
  assert.equal(lastCompletedSeasonBefore("2024-12-21", "calendar"), 2024);
});

test("top-5 strengths stay published and extra leagues start from the 0.85 prior", () => {
  assert.equal(leagueStrengthFor(39), 1.15);
  assert.equal(leagueStrengthFor(61), 0.92);
  assert.equal(leagueStrengthFor(94), 0.85);
  assert.equal(leagueStrengthFor(253), 0.85);
});

test("complete extra-league fits replace the 0.85 prior", () => {
  setCalibratedLeagueStrengths([
    { leagueId: 94, strength: 0.761 },
    { leagueId: 40, strength: 0.775 },
    { leagueId: 88, strength: 0.774 },
    { leagueId: 144, strength: 0.783 },
    { leagueId: 253, strength: 0.7 },
  ]);
  assert.equal(leagueStrengthFor(94), 0.761);
  assert.equal(leagueStrengthFor(40), 0.775);
  assert.equal(leagueStrengthFor(88), 0.774);
  assert.equal(leagueStrengthFor(144), 0.783);
  assert.equal(leagueStrengthFor(253), 0.85);
  setCalibratedLeagueStrengths([]);
});

test("shrinkage pulls a small fee sample toward the prior", () => {
  assert.equal(shrinkStrength(0.6, 0), 0.85);
  const shrunk = shrinkStrength(0.6, 30);
  assert.ok(shrunk > 0.6 && shrunk < 0.85);
});

test("a forward well below the Premier League ceiling is cheaper in a weaker league", () => {
  const base = {
    age: 25,
    positionGroup: "FW",
    standingRank: 10,
    leagueTeamCount: 20,
    teamPlayed: 16,
    teamPoints: 20,
    seasonMinutes: 800,
    seasonRating: 6.8,
    seasonGoals: 4,
    seasonAssists: 1,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
  };
  const pl = computeExchangeXIValue({ ...base, leagueId: 39 }).modelValue;
  const weaker = computeExchangeXIValue({
    ...base,
    leagueId: 144,
    leagueTeamCount: 18,
    leagueStrengthOverride: 0.7,
  }).modelValue;
  assert.ok(pl > 20 && pl < 40, `Expected PL value around 20-40, got ${pl}`);
  assert.ok(weaker < pl, `Expected weaker league ${weaker} < PL ${pl}`);
  assert.ok(pl < 210, "Comparison must stay below the forward ceiling");
});

test("sample price table stays below the Premier League ceiling", () => {
  const rows = samplePriceTable([
    { leagueId: 94, league: "Primeira Liga", strength: 0.8 },
  ]);
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.ok(row.premierLeague < 210, `${row.label} hit the ceiling at ${row.premierLeague}`);
  }
});

test("strength fit recovers a weaker synthetic league", () => {
  const samples = Array.from({ length: 12 }, (_, i) => {
    const sample = {
      apiPlayerId: i + 1,
      leagueId: 94,
      fee: 1,
      transferDate: "2024-07-01",
      age: 25,
      positionGroup: "FW",
      standingRank: 6,
      leagueTeamCount: 18,
      teamPlayed: 34,
      teamPoints: 50,
      slices: [
        { season: 2023, minutes: 1800, rating: 7.0, goals: 8, assists: 3, teamPlayed: 34 },
      ],
    };
    sample.fee = computeExchangeXIValue({
      age: sample.age,
      positionGroup: "FW",
      leagueId: 94,
      standingRank: sample.standingRank,
      leagueTeamCount: sample.leagueTeamCount,
      teamPlayed: sample.teamPlayed,
      teamPoints: sample.teamPoints,
      seasonMinutes: 1800,
      seasonRating: 7.0,
      seasonGoals: 8,
      seasonAssists: 3,
      recentAvgRating: null,
      recentGamesCount: 0,
      recentMinutes: 0,
      leagueStrengthOverride: 0.72,
    }).modelValue;
    return sample;
  });
  const fitted = fitLeagueStrength(samples);
  assert.ok(fitted != null && Math.abs(fitted - 0.72) <= 0.03, `fitted ${fitted}`);
});

test("MLS removal migration refunds holdings and marks players and teams inactive", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations")).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files.filter((name) => name < "019_remove_mls.sql")) {
      await db.exec(await readFile(`migrations/${file}`, "utf8"));
    }
    await db.query(`
      insert into teams (api_team_id, name, short_name, color, league_id, league_name)
      values (1600, 'Test MLS FC', 'MLS', '#000000', 253, 'MLS')
    `);
    await db.query(`
      insert into players (
        id, api_player_id, name, short_name, initials, position, position_group,
        club, club_short, club_color, league_id, league, active, current_price, prev_price, search_text
      ) values (
        'mls-player', 900001, 'MLS Player', 'MLS', 'MP', 'ST', 'FW',
        'Test MLS FC', 'MLS', '#000000', 253, 'MLS', true, 10, 10, 'mls player'
      )
    `);
    const user = await db.query(
      "insert into users (nickname, nickname_normalized, cash) values ('MlsHolder', 'mlsholder', 1000) returning id",
    );
    await db.query(
      "insert into holdings (user_id, player_id, shares, avg_cost) values ($1, 'mls-player', 4, 12.5)",
      [user.rows[0].id],
    );

    const migration = await readFile("migrations/019_remove_mls.sql", "utf8");
    await db.exec(migration);
    await db.exec(migration);

    const player = await db.query("select active from players where id = 'mls-player'");
    const team = await db.query("select active from teams where api_team_id = 1600");
    const cash = await db.query("select cash from users where nickname_normalized = 'mlsholder'");
    const holdings = await db.query("select count(*)::int as cnt from holdings where player_id = 'mls-player'");
    const note = await db.query("select value from game_meta where key = 'mls_holdings_refund'");
    assert.equal(player.rows[0].active, false);
    assert.equal(team.rows[0].active, false);
    assert.equal(Number(cash.rows[0].cash), 1050);
    assert.equal(holdings.rows[0].cnt, 0);
    assert.match(String(note.rows[0].value), /avg_cost/);
  } finally {
    await db.close();
  }
});
