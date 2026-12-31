import { asNumber, sql } from "./db";

export type LeagueLineupStat = {
  team?: { id?: number };
  league?: { id?: number; season?: number };
  games?: { lineups?: number | null };
};

export type StoredLineup = { apiPlayerId: number; season: number; leagueId: number; teamId: number; lineups: number };

export function knownCount(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

export function collectLineups(out: StoredLineup[], apiPlayerId: number, season: number, stats: LeagueLineupStat[] | undefined): void {
  for (const st of stats ?? []) {
    const lineups = knownCount(st.games?.lineups);
    if (lineups == null || !st.team?.id || st.league?.id == null) continue;
    out.push({ apiPlayerId, season: st.league.season ?? season, leagueId: st.league.id, teamId: st.team.id, lineups });
  }
}

export async function saveLineups(rows: StoredLineup[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const unique = new Map<string, StoredLineup>();
    for (const r of batch) unique.set([r.apiPlayerId, r.season, r.leagueId, r.teamId].join(":"), r);
    const payload = [...unique.values()].map((r) => ({
      api_player_id: r.apiPlayerId, season: r.season, league_id: r.leagueId, team_id: r.teamId, lineups: r.lineups,
    }));
    await sql(
      "insert into player_club_lineups (api_player_id, season, league_id, team_id, lineups) " +
      "select api_player_id, season, league_id, team_id, lineups from jsonb_to_recordset($1::jsonb) " +
      "as x(api_player_id integer, season integer, league_id integer, team_id integer, lineups integer) " +
      "on conflict (api_player_id, season, league_id, team_id) do update set lineups = excluded.lineups, fetched_at = now()",
      [JSON.stringify(payload)],
    );
  }
}

/**
 * Starts for one club in the current season.
 * Prefer the club's season record, then the match log when every appearance has a known start flag.
 * Returns null when the count is unknown. Zero is returned only when the data says zero.
 */
export async function resolveLineups(input: {
  playerId: string;
  teamId: number;
  leagueId: number;
  season: number;
  appearances: number | null;
  minutes: number | null;
}): Promise<number | null> {
  const stored = await sql<{ lineups: number | null }>(
    "select l.lineups from players p join player_club_lineups l on l.api_player_id = p.api_player_id " +
      "where p.id = $1 and l.season = $2 and l.team_id = $3 and l.league_id = $4 and l.lineups is not null",
    [input.playerId, input.season, input.teamId, input.leagueId],
  );
  if (stored[0]) return knownCount(stored[0].lineups);

  const logged = await sql<{ starts: number; unknown: number; appearances: number; total: number }>(
    "select count(*) filter (where s.started = true)::int as starts, " +
      "count(*) filter (where s.played = true and s.started is null)::int as unknown, " +
      "count(*) filter (where s.played = true)::int as appearances, " +
      "count(*)::int as total " +
      "from players p join player_match_stats s on s.api_player_id = p.api_player_id " +
      "join fixtures f on f.api_fixture_id = s.api_fixture_id " +
      "where p.id = $1 and s.api_team_id = $2 and s.league_id = $3 " +
      "and s.match_date >= $4::date and f.status in ('FT','AET','PEN')",
    [input.playerId, input.teamId, input.leagueId, input.season + "-07-01"],
  );
  const row = logged[0];
  if (!row || asNumber(row.total) === 0 || asNumber(row.unknown) > 0) return null;
  // A partial match log is a lower bound, not the season count.
  if (input.appearances != null && asNumber(row.appearances) < input.appearances) return null;
  return asNumber(row.starts);
}

export function startedFromSubstitute(substitute: unknown): boolean | null {
  return typeof substitute === "boolean" ? !substitute : null;
}

type FixturePlayerTeam = {
  team?: { id?: number };
  players?: Array<{
    player?: { id?: number };
    statistics?: Array<{ games?: { substitute?: boolean | null } }>;
  }>;
};

let fetchedRequests = 0;
export function lineupFetchCount(): number { return fetchedRequests; }

async function fetchData<T>(path: string): Promise<T | null> {
  const { countedApiFootballFetch } = await import("./api-football-client");
  const { remainingApiFootballBudget } = await import("./api-football-usage");
  if (!process.env.API_FOOTBALL_KEY?.trim()) return null;
  if ((await remainingApiFootballBudget()) <= 250) return null;
  fetchedRequests += 1;
  const response = await countedApiFootballFetch(path, 18_000);
  if (!response || !response.ok) return null;
  const data = (await response.json()) as { response?: T; errors?: unknown };
  const errors = data.errors;
  if (Array.isArray(errors) ? errors.length > 0 : errors && typeof errors === "object" && Object.keys(errors).length > 0) {
    return null;
  }
  return data.response ?? null;
}

/** Fetch the season record for one player, including every club and league. */
export async function fetchPlayerLineups(apiPlayerId: number, season: number): Promise<boolean> {
  try {
    const response = await fetchData<Array<{ player?: { id?: number }; statistics?: LeagueLineupStat[] }>>(
      "/players?id=" + apiPlayerId + "&season=" + season,
    );
    if (!response) return false;
    const item = response.find((x) => x.player?.id === apiPlayerId);
    const rows: StoredLineup[] = [];
    collectLineups(rows, apiPlayerId, season, item?.statistics);
    await saveLineups(rows);
    // A successful response that lacks the count makes older cached counts unusable.
    for (const st of item?.statistics ?? []) {
      if (knownCount(st.games?.lineups) == null && st.team?.id && st.league?.id != null) {
        await sql(
          "delete from player_club_lineups where api_player_id=$1 and season=$2 and league_id=$3 and team_id=$4",
          [apiPlayerId, st.league.season ?? season, st.league.id, st.team.id],
        );
      }
    }
    return true;
  } catch (error) {
    console.warn("[lineups] player fetch failed:", error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** Fill missing start flags from fixture player data for one club. */
export async function fetchFixtureStarts(
  playerId: string,
  teamId: number,
  leagueId: number,
  season: number,
  maxFixtures = 20,
): Promise<void> {
  const fixtures = await sql<{ api_fixture_id: number }>(
    "select s.api_fixture_id from players p join player_match_stats s on s.api_player_id=p.api_player_id " +
    "join fixtures f on f.api_fixture_id=s.api_fixture_id " +
    "where p.id=$1 and s.api_team_id=$2 and s.league_id=$3 and s.match_date >= $4::date " +
    "and s.played=true and s.started is null and f.status in ('FT','AET','PEN') " +
    "order by s.match_date desc, s.api_fixture_id desc limit $5",
    [playerId, teamId, leagueId, season + "-07-01", maxFixtures],
  );
  for (const f of fixtures) {
    try {
      const response = await fetchData<FixturePlayerTeam[]>("/fixtures/players?fixture=" + f.api_fixture_id);
      if (!response) return;
      const payload: Array<{ api_player_id: number; api_team_id: number; started: boolean }> = [];
      for (const team of response) {
        if (!team.team?.id) continue;
        for (const entry of team.players ?? []) {
          const started = startedFromSubstitute(entry.statistics?.[0]?.games?.substitute);
          if (entry.player?.id && started != null) {
            payload.push({ api_player_id: entry.player.id, api_team_id: team.team.id, started });
          }
        }
      }
      if (payload.length > 0) {
        await sql(
          "update player_match_stats s set started=x.started from jsonb_to_recordset($2::jsonb) " +
          "as x(api_player_id integer, api_team_id integer, started boolean) " +
          "where s.api_fixture_id=$1 and s.api_player_id=x.api_player_id and s.api_team_id=x.api_team_id",
          [f.api_fixture_id, JSON.stringify(payload)],
        );
      }
    } catch (error) {
      console.warn("[lineups] fixture fetch failed:", error instanceof Error ? error.message : String(error));
      return;
    }
  }
}
