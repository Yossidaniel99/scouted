import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import { BOT_BADGE_EXPLANATION } from "../src/lib/bots-enabled.ts";
import { extraLeaguesEnabled } from "../src/lib/extra-leagues-flag.ts";
import {
  decideRefresh,
  healthStatusFromFixturesSync,
} from "../src/lib/refresh-decision.ts";
import {
  lastCompletedSeasonBefore,
  leagueFitStatus,
  pickCareerRowForLeagueSeason,
  sellingLeagueIdForTransfer,
  shrinkStrength,
} from "../src/lib/league-calibration.ts";
import { mostRecentSlot } from "../src/lib/schedule.ts";

function baseInput(now) {
  const slot = mostRecentSlot(now);
  const afterSlot = new Date(slot.getTime() + 60_000).toISOString();
  return {
    now,
    apiFootballKeyPresent: true,
    universeCount: 6650,
    coveredLeagueIds: [39, 140, 135, 78, 61, 94, 40, 88, 144],
    requiredLeagueIds: [39, 140, 135, 78, 61, 94, 40, 88, 144],
    unvaluedVisibleCount: 0,
    footballFetchedAt: afterSlot,
    newsFetchedAt: afterSlot,
    lastSuccessAt: afterSlot,
    apiFootballSnapshotReady: true,
    nextPostMatchAt: null,
    lastFixturesSyncAt: afterSlot,
    lastSquadSyncAt: afterSlot,
    lastInjuriesSyncAt: afterSlot,
    lastStandingsSyncAt: afterSlot,
    syncRunStep: "complete",
  };
}

test("extra-league unpriced players do not force a valuations-only refresh", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const decision = decideRefresh({
    ...baseInput(now),
    unvaluedVisibleCount: 0,
  });
  assert.equal(decision.needed, false);
  assert.equal(decision.reason, "current");
});

test("missed slot is evaluated before missing valuations", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const slot = mostRecentSlot(now);
  const decision = decideRefresh({
    ...baseInput(now),
    lastSuccessAt: new Date(slot.getTime() - 60_000).toISOString(),
    unvaluedVisibleCount: 12,
  });
  assert.equal(decision.reason, "missed-slot");
});

test("post-match refresh is evaluated before missing valuations", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const decision = decideRefresh({
    ...baseInput(now),
    nextPostMatchAt: new Date(now.getTime() - 1_000).toISOString(),
    lastSuccessAt: new Date(now.getTime() - 60_000).toISOString(),
    unvaluedVisibleCount: 4,
  });
  assert.equal(decision.reason, "post-match");
});

test("stale fixtures sync after a claimed success still needs a full refresh", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const decision = decideRefresh({
    ...baseInput(now),
    lastFixturesSyncAt: "2026-12-30T18:00:53.966Z",
    lastSquadSyncAt: "2026-12-30T19:52:35.066Z",
    lastStandingsSyncAt: "2026-12-30T19:49:17.288Z",
    lastInjuriesSyncAt: "2026-12-30T18:01:01.267Z",
    unvaluedVisibleCount: 0,
  });
  assert.equal(decision.needed, true);
  assert.notEqual(decision.reason, "valuations-missing");
});

test("an interrupted sync after squads is resumed", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const decision = decideRefresh({
    ...baseInput(now),
    syncRunStep: "squads",
  });
  assert.equal(decision.reason, "sync-incomplete");
});

test("visible unpriced players still request a valuations publish", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const decision = decideRefresh({
    ...baseInput(now),
    unvaluedVisibleCount: 3,
  });
  assert.equal(decision.reason, "valuations-missing");
});

test("enabling extra leagues prices them immediately and does not loop once valued", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  const pending = decideRefresh({
    ...baseInput(now),
    unvaluedVisibleCount: 2548,
  });
  assert.equal(pending.needed, true);
  assert.equal(pending.reason, "valuations-missing");

  const settled = decideRefresh({
    ...baseInput(now),
    unvaluedVisibleCount: 0,
  });
  assert.equal(settled.needed, false);
  assert.equal(settled.reason, "current");
});

test("health is degraded when fixtures sync is older than 14 hours", () => {
  const now = new Date("2026-12-31T09:00:00Z");
  assert.equal(healthStatusFromFixturesSync("2026-12-30T18:00:53.966Z", now), "degraded");
  assert.equal(healthStatusFromFixturesSync("2026-12-31T08:00:00Z", now), "ok");
});

test("calibration keeps the prior unless n>=40 and CV error beats the prior", () => {
  assert.equal(leagueFitStatus(36, 40, 50), "insufficient");
  assert.equal(leagueFitStatus(40, 55, 50), "insufficient");
  assert.equal(leagueFitStatus(40, 49, 50), "complete");
  assert.equal(shrinkStrength(0.6, 30), (30 * 0.6 + 30 * 0.85) / 60);
});

test("selling-league career rows use the stint with the most minutes", () => {
  const rows = [
    { apiPlayerId: 1, season: 2023, leagueId: 94, teamId: 10, minutes: 400, rating: 6.8, goals: 1, assists: 0, teamPlayed: 34 },
    { apiPlayerId: 1, season: 2023, leagueId: 94, teamId: 11, minutes: 1800, rating: 7.1, goals: 8, assists: 3, teamPlayed: 34 },
    { apiPlayerId: 1, season: 2023, leagueId: 39, teamId: 12, minutes: 2200, rating: 7.4, goals: 12, assists: 4, teamPlayed: 38 },
  ];
  const picked = pickCareerRowForLeagueSeason(rows, 94, 2023);
  assert.equal(picked?.teamId, 11);
  assert.equal(picked?.minutes, 1800);
  assert.equal(
    sellingLeagueIdForTransfer({
      fromTeamId: 11,
      season: 2023,
      teamLeagueById: new Map([[11, 94]]),
      careerRows: rows,
    }),
    94,
  );
  assert.equal(lastCompletedSeasonBefore("2024-07-15", "european"), 2023);
});

test("leaderboard bot copy matches the euro display", () => {
  assert.match(BOT_BADGE_EXPLANATION, /€10M/);
  assert.match(BOT_BADGE_EXPLANATION, /€1M per coin/);
  assert.equal(extraLeaguesEnabled(), false);
});

test("career season copy does not bump fetched_at when stats are unchanged", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations")).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      await db.exec(await readFile(`migrations/${file}`, "utf8"));
    }
    await db.query(`
      insert into players (
        id, api_player_id, name, short_name, initials, position, position_group,
        club, club_short, club_color, league_id, league, active, season_minutes,
        season_appearances, season_goals, season_assists, current_price, prev_price, search_text
      ) values (
        'p-1', 1, 'Test Player', 'Test', 'TP', 'ST', 'FW',
        'Porto', 'POR', '#0000AA', 94, 'Primeira Liga', true, 900,
        12, 4, 1, 10, 10, 'test player porto'
      )
    `);
    await db.query(`
      insert into player_career_season_stats (
        api_player_id, season, league_id, team_id, league_name, team_name,
        appearances, minutes, rating, goals, assists, source, fetched_at
      ) values (1, 2026, 94, 0, 'Primeira Liga', 'Porto', 12, 900, null, 4, 1, 'API-Football', '2026-12-01T00:00:00Z')
    `);
    await db.query(`
      insert into player_career_season_stats (
        api_player_id, season, league_id, team_id, league_name, team_name,
        appearances, minutes, rating, goals, assists, team_played, source
      )
      select
        api_player_id, 2026, coalesce(league_id, 0), coalesce(api_team_id, 0),
        league, club, season_appearances, season_minutes, season_rating,
        season_goals, season_assists, null, 'API-Football'
      from players
      where api_player_id is not null and merged_into is null and season_minutes > 0
      on conflict (api_player_id, season, league_id, team_id) do update set
        appearances = excluded.appearances,
        minutes = excluded.minutes,
        rating = excluded.rating,
        goals = excluded.goals,
        assists = excluded.assists,
        league_name = excluded.league_name,
        team_name = excluded.team_name,
        fetched_at = now()
      where player_career_season_stats.appearances is distinct from excluded.appearances
         or player_career_season_stats.minutes is distinct from excluded.minutes
         or player_career_season_stats.rating is distinct from excluded.rating
         or player_career_season_stats.goals is distinct from excluded.goals
         or player_career_season_stats.assists is distinct from excluded.assists
         or player_career_season_stats.league_name is distinct from excluded.league_name
         or player_career_season_stats.team_name is distinct from excluded.team_name
    `);
    const row = await db.query("select fetched_at from player_career_season_stats where api_player_id = 1");
    assert.equal(new Date(row.rows[0].fetched_at).toISOString(), "2026-12-01T00:00:00.000Z");
  } finally {
    await db.close();
  }
});
