import { asNumber, sql } from "./db";
import { MLS_LEAGUE_ID, SYNC_LEAGUES } from "./club-meta";
import { fetchPlayerLineups, knownCount, resolveLineups } from "./player-lineups";
import { europeanSeasonYear } from "./league-season";

const SYNC_LEAGUE_IDS = SYNC_LEAGUES.map((league) => league.id);

export type ClubCorrection = {
  id: string;
  name: string;
  oldClub: string;
  newClub: string;
  oldLeague: string | null;
  newLeague: string | null;
  oldMinutes: number;
  newMinutes: number;
};

type LatestClubRow = {
  id: string;
  name: string;
  club: string;
  league: string | null;
  api_team_id: number | null;
  league_id: number | null;
  season_minutes: number | null;
  season_lineups: number | null;
  api_player_id: number;
  latest_team_id: number;
  team_name: string;
  team_short: string;
  team_color: string;
  team_logo: string | null;
  team_league_id: number;
  team_league_name: string;
};

/**
 * When league syncs disagree, the club on the player's latest finished fixture
 * in the current season wins. Tie-break: match date, then fixture id, then team id.
 * Fixtures before the current season are ignored so a summer transfer is not
 * pulled back to last season's club. The latest fixture is chosen across all
 * leagues, so an older fixture in a synced league cannot override a newer one
 * outside the synced leagues.
 */
export async function reconcileClubsFromLatestFixtures(now = new Date()): Promise<{
  corrected: number;
  examples: ClubCorrection[];
}> {
  const season = europeanSeasonYear(now);
  const seasonStart = season + "-07-01";

  const rows = await sql<LatestClubRow>(
    "with latest as (" +
      " select distinct on (s.api_player_id) s.api_player_id, s.api_team_id" +
      " from player_match_stats s" +
      " join fixtures f on f.api_fixture_id = s.api_fixture_id" +
      " where s.api_player_id is not null" +
      " and s.api_team_id is not null" +
      " and s.match_date >= $1::date" +
      " and f.status in ('FT', 'AET', 'PEN')" +
      " order by s.api_player_id, s.match_date desc, s.api_fixture_id desc, s.api_team_id desc" +
    ")" +
    " select p.id," +
      " coalesce(p.short_name, p.name) as name," +
      " p.club, p.league, p.api_team_id, p.league_id, p.season_minutes, p.season_lineups, p.api_player_id," +
      " latest.api_team_id as latest_team_id," +
      " t.name as team_name, t.short_name as team_short, t.color as team_color," +
      " t.logo_url as team_logo, t.league_id as team_league_id, t.league_name as team_league_name" +
    " from players p" +
    " join latest on latest.api_player_id = p.api_player_id" +
    " join teams t on t.api_team_id = latest.api_team_id" +
    " where p.merged_into is null" +
      " and p.api_player_id is not null" +
      " and (p.api_team_id is distinct from latest.api_team_id or p.league_id is distinct from t.league_id)" +
    " and (t.league_id = any($2::int[]) or p.league_id = any($2::int[]))" +
    " order by p.id",
    [seasonStart, SYNC_LEAGUE_IDS],
  );

  const examples: ClubCorrection[] = [];
  for (const row of rows) {
    const stats = await statsForTeam(row.id, row.latest_team_id, row.team_league_id, season, seasonStart);
    const input = {
      playerId: row.id,
      teamId: Number(row.latest_team_id),
      leagueId: Number(row.team_league_id),
      season,
      appearances: stats.appearances,
      minutes: stats.minutes,
    };
    let lineups = await resolveLineups(input);
    const sameClub =
      row.api_team_id != null && Number(row.api_team_id) === Number(row.latest_team_id) &&
      Number(row.league_id) === Number(row.team_league_id);
    if (lineups == null && sameClub && Number(row.season_lineups) > 0) {
      lineups = knownCount(row.season_lineups);
    }
    if (lineups == null && process.env.API_FOOTBALL_KEY?.trim()) {
      await fetchPlayerLineups(Number(row.api_player_id), season);
      lineups = await resolveLineups(input);
    }
    await sql(
      "update players set club = $2, club_short = $3, club_color = $4," +
        " club_logo_url = coalesce($5, club_logo_url), api_team_id = $6, league_id = $7, league = $8," +
        " season_appearances = $9, season_lineups = $10, season_minutes = $11, season_rating = $12," +
        " season_goals = $13, season_assists = $14, stats_updated_at = now()," +
        " active = case when $7::int = $15::int then false else active end" +
        " where id = $1 and merged_into is null",
      [
        row.id,
        row.team_name,
        row.team_short,
        row.team_color,
        row.team_logo,
        row.latest_team_id,
        row.team_league_id,
        row.team_league_name,
        stats.appearances,
        lineups,
        stats.minutes,
        stats.rating,
        stats.goals,
        stats.assists,
        MLS_LEAGUE_ID,
      ],
    );
    examples.push({
      id: row.id,
      name: row.name,
      oldClub: row.club,
      newClub: row.team_name,
      oldLeague: row.league,
      newLeague: row.team_league_name,
      oldMinutes: asNumber(row.season_minutes ?? 0),
      newMinutes: stats.minutes,
    });
  }

  if (examples.length > 0) {
    console.log("[club] corrected " + examples.length + " player club assignments from latest finished fixtures");
    console.log("[club] examples " + JSON.stringify(examples.slice(0, 8)));
  }
  return { corrected: examples.length, examples };
}

async function statsForTeam(
  playerId: string,
  teamId: number,
  leagueId: number,
  season: number,
  seasonStart: string,
): Promise<{
  appearances: number;
  minutes: number;
  rating: number | null;
  goals: number;
  assists: number;
}> {
  const career = await sql<{
    appearances: number;
    minutes: number;
    rating: string | number | null;
    goals: number;
    assists: number;
  }>(
    "select s.appearances, s.minutes, s.rating, s.goals, s.assists" +
      " from players p" +
      " join player_career_season_stats s on s.api_player_id = p.api_player_id" +
      " where p.id = $1 and s.season = $2 and s.team_id = $3" +
      " order by case when s.league_id = $4 then 0 else 1 end, s.minutes desc, s.league_id asc" +
      " limit 1",
    [playerId, season, teamId, leagueId],
  ).catch(() => []);

  if (career[0] && asNumber(career[0].minutes) > 0) {
    const rating = career[0].rating == null ? null : asNumber(career[0].rating);
    return {
      appearances: asNumber(career[0].appearances),
      minutes: asNumber(career[0].minutes),
      rating: rating != null && rating > 0 ? rating : null,
      goals: asNumber(career[0].goals),
      assists: asNumber(career[0].assists),
    };
  }

  const logged = await sql<{
    appearances: string | number;
    minutes: string | number;
    rating: string | number | null;
    goals: string | number;
    assists: string | number;
  }>(
    "select count(*) filter (where s.played = true)::int as appearances," +
      " coalesce(sum(s.minutes) filter (where s.played = true), 0)::int as minutes," +
      " avg(s.rating) filter (where s.played = true and s.rating is not null) as rating," +
      " coalesce(sum(s.goals) filter (where s.played = true), 0)::int as goals," +
      " coalesce(sum(s.assists) filter (where s.played = true), 0)::int as assists" +
      " from players p" +
      " join player_match_stats s on s.api_player_id = p.api_player_id" +
      " where p.id = $1 and s.api_team_id = $2 and s.match_date >= $3::date",
    [playerId, teamId, seasonStart],
  );

  const row = logged[0];
  const loggedMinutes = asNumber(row?.minutes ?? 0);
  if (loggedMinutes <= 0 && career[0]) {
    const rating = career[0].rating == null ? null : asNumber(career[0].rating);
    return {
      appearances: asNumber(career[0].appearances),
      minutes: asNumber(career[0].minutes),
      rating: rating != null && rating > 0 ? rating : null,
      goals: asNumber(career[0].goals),
      assists: asNumber(career[0].assists),
    };
  }
  const rating = row?.rating == null ? null : Math.round(asNumber(row.rating) * 100) / 100;
  return {
    appearances: asNumber(row?.appearances ?? 0),
    minutes: loggedMinutes,
    rating: rating != null && rating > 0 ? rating : null,
    goals: asNumber(row?.goals ?? 0),
    assists: asNumber(row?.assists ?? 0),
  };
}
