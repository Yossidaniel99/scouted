import { asNumber, sql } from "./db";
import {
  backcalcCareerValues,
  CURRENT_SEASON,
  type CareerSeasonStat,
  type HistoricalStanding,
} from "./career-value";
import type { PositionGroup } from "./valuation";
import { applyTransferOverrides, transferDestinationRejected } from "./transfer-guard";

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export async function copyCurrentSeasonIntoCareerStats(): Promise<void> {
  await sql(`
    insert into player_career_season_stats (
      api_player_id, season, league_id, team_id, league_name, team_name,
      appearances, minutes, rating, goals, assists, team_played, source
    )
    select
      api_player_id,
      $1,
      coalesce(league_id, 0),
      coalesce(api_team_id, 0),
      league,
      club,
      season_appearances,
      season_minutes,
      season_rating,
      season_goals,
      season_assists,
      null,
      'API-Football'
    from players
    where api_player_id is not null
      and merged_into is null
      and season_minutes > 0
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
  `, [CURRENT_SEASON]);
}

export async function rebuildCareerValuesForPlayer(playerId: string): Promise<number> {
  const players = await sql<{
    id: string;
    api_player_id: number | null;
    birth_date: string | Date | null;
    position_group: PositionGroup;
  }>(
    "select id, api_player_id, birth_date, position_group from players where id = $1 limit 1",
    [playerId],
  );
  const player = players[0];
  if (!player?.api_player_id) return 0;

  const seasonRows = await sql<{
    season: number;
    league_id: number;
    team_id: number;
    minutes: number;
    rating: string | number | null;
    goals: number;
    assists: number;
    team_played: number | null;
    appearances: number;
  }>(
    `select season, league_id, team_id, minutes, rating, goals, assists, team_played, appearances
     from player_career_season_stats
     where api_player_id = $1`,
    [player.api_player_id],
  );

  const seasons: CareerSeasonStat[] = seasonRows.map((row) => ({
    season: row.season,
    leagueId: row.league_id || null,
    teamId: row.team_id || null,
    minutes: row.minutes,
    rating: row.rating == null ? null : asNumber(row.rating),
    goals: row.goals,
    assists: row.assists,
    teamPlayed: row.team_played,
    appearances: row.appearances,
  }));

  const standingRows = await sql<{
    league_id: number;
    season: number;
    team_id: number;
    standing_rank: number | null;
    points: number | null;
    played: number | null;
    team_count: number | null;
  }>(
    `select league_id, season, team_id, standing_rank, points, played, team_count
     from historical_standings
     where (league_id, season) in (
       select distinct league_id, season from player_career_season_stats where api_player_id = $1
     )`,
    [player.api_player_id],
  ).catch(() => []);

  const standings: HistoricalStanding[] = standingRows.map((row) => ({
    leagueId: row.league_id,
    season: row.season,
    teamId: row.team_id,
    standingRank: row.standing_rank,
    points: row.points,
    played: row.played,
    teamCount: row.team_count,
  }));

  const birthDate = player.birth_date ? dateOnly(player.birth_date) : null;
  const today = new Date().toISOString().slice(0, 10);
  const points = backcalcCareerValues({
    birthDate,
    positionGroup: player.position_group,
    seasons,
    standings,
    today,
  });

  await sql("delete from player_career_values where player_id = $1", [playerId]);
  for (const point of points) {
    await sql(
      `insert into player_career_values (player_id, as_of, season, model_value, method, inputs, computed_at)
       values ($1, $2::date, $3, $4, $5, $6::jsonb, now())`,
      [playerId, point.asOf, point.season, point.modelValue, point.method, JSON.stringify(point.inputs)],
    );
  }
  return points.length;
}

export async function copyPriorSeasonsIntoCareerStats(): Promise<void> {
  await sql(`
    insert into player_career_season_stats (
      api_player_id, season, league_id, team_id, appearances, minutes, rating, goals, assists, team_played, source
    )
    select
      api_player_id, season, coalesce(league_id, 0), coalesce(team_id, 0),
      appearances, minutes, rating, goals, assists, team_played, source
    from player_season_stats
    on conflict (api_player_id, season, league_id, team_id) do nothing
  `);
}

export async function rebuildCareerValuesFromStoredStats(limit = 400): Promise<number> {
  await copyPriorSeasonsIntoCareerStats().catch(() => undefined);
  await copyCurrentSeasonIntoCareerStats().catch(() => undefined);
  const rows = await sql<{ id: string }>(
    `select p.id
     from players p
     where p.merged_into is null
       and p.api_player_id is not null
       and (
         not exists (select 1 from player_career_values v where v.player_id = p.id)
         or exists (
           select 1 from player_career_season_stats s
           where s.api_player_id = p.api_player_id
             and s.fetched_at > coalesce(
               (select max(v.computed_at) from player_career_values v where v.player_id = p.id),
               'epoch'::timestamptz
             )
         )
       )
     order by p.current_price desc, p.traded_volume_7d desc
     limit $1`,
    [limit],
  );
  let rebuilt = 0;
  for (const row of rows) {
    rebuilt += (await rebuildCareerValuesForPlayer(row.id)) > 0 ? 1 : 0;
  }
  return rebuilt;
}

export type CareerChartPayload = {
  estimates: Array<{ date: string; value: number; season: number }>;
  live: Array<{ date: string; value: number; origin: string }>;
  transfers: Array<{
    date: string;
    feeMillions: number | null;
    feeText: string | null;
    fromTeam: string | null;
    toTeam: string | null;
  }>;
  backfillStatus: string | null;
  seasonsStored: number;
};

export async function loadCareerChart(
  playerId: string,
  liveHistory?: Array<{ date: string; price: number; origin: string }>,
): Promise<CareerChartPayload> {
  const [estimates, live, transfers, state, seasonCount] = await Promise.all([
    sql<{ as_of: string | Date; model_value: string | number; season: number }>(
      "select as_of, model_value, season from player_career_values where player_id = $1 order by as_of",
      [playerId],
    ).catch(() => []),
    liveHistory
      ? Promise.resolve(
          liveHistory.map((point) => ({
            price_date: point.date,
            price: point.price,
            origin: point.origin,
          })),
        )
      : sql<{ price_date: string | Date; price: string | number; origin: string }>(
          "select price_date, price, origin from price_history where player_id = $1 order by price_date",
          [playerId],
        ).catch(() => []),
    sql<{
      api_player_id: number | null;
      name: string | null;
    }>("select api_player_id, name from players where id = $1", [playerId]).then(async (rows) => {
      const apiId = rows[0]?.api_player_id;
      if (apiId == null) return [];
      const [stored, overrides] = await Promise.all([
        sql<{
          transfer_date: string | Date;
          fee_millions: string | number | null;
          fee_text: string | null;
          from_team: string | null;
          to_team: string | null;
          to_team_id: number;
        }>(
          `select transfer_date, fee_millions, fee_text, from_team, to_team, to_team_id
           from player_transfers where api_player_id = $1 order by transfer_date`,
          [apiId],
        ).catch(() => []),
        sql<{
          stored_date: string;
          from_team: string | null;
          to_team: string | null;
          action: "suppress" | "redate";
          corrected_date: string | null;
        }>(
          `select stored_date::text as stored_date, from_team, to_team, action, corrected_date::text as corrected_date
           from transfer_row_overrides where api_player_id = $1`,
          [apiId],
        ).catch(() => []),
      ]);
      const playerName = rows[0]?.name ?? null;
      return applyTransferOverrides(
        stored.map((row) => ({
          ...row,
          transfer_date: dateOnly(row.transfer_date),
          from_team_id: 0,
        })),
        overrides.map((row) => ({
          ...row,
          stored_date: dateOnly(row.stored_date),
          corrected_date: row.corrected_date ? dateOnly(row.corrected_date) : null,
        })),
      ).filter(
        (row) =>
          !transferDestinationRejected({
            toTeamId: row.to_team_id || (row.to_team ? 1 : 0),
            toTeam: row.to_team,
            playerName,
          }),
      );
    }),
    sql<{ status: string }>(
      "select status from career_backfill_state where player_id = $1",
      [playerId],
    ).catch(() => []),
    sql<{ api_player_id: number | null }>(
      "select api_player_id from players where id = $1",
      [playerId],
    ).then(async (rows) => {
      const apiId = rows[0]?.api_player_id;
      if (apiId == null) return 0;
      const count = await sql<{ cnt: string | number }>(
        "select count(distinct season) as cnt from player_career_season_stats where api_player_id = $1 and minutes > 0",
        [apiId],
      ).catch(() => [{ cnt: 0 }]);
      return asNumber(count[0]?.cnt ?? 0);
    }),
  ]);

  return {
    estimates: estimates.map((row) => ({
      date: dateOnly(row.as_of),
      value: asNumber(row.model_value),
      season: row.season,
    })),
    live: live.map((row) => ({
      date: dateOnly(row.price_date),
      value: asNumber(row.price),
      origin: row.origin,
    })),
    transfers: transfers.map((row) => ({
      date: dateOnly(row.transfer_date),
      feeMillions: row.fee_millions == null ? null : asNumber(row.fee_millions),
      feeText: row.fee_text,
      fromTeam: row.from_team,
      toTeam: row.to_team,
    })),
    backfillStatus: state[0]?.status ?? null,
    seasonsStored: seasonCount,
  };
}
