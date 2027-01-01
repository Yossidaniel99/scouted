import { countedApiFootballFetch } from "./api-football-client";
import { collectLineups, knownCount, resolveLineups, saveLineups, startedFromSubstitute, type StoredLineup } from "./player-lineups";
import {
  loadDampingContext,
  refreshUnusedSeasonInjuryHistory,
  unusedDampingFor,
} from "./unused-season-damping";
import {
  absenceDecay,
  availabilityFor,
  blendFee,
  feeAnchorFor,
  loadAvailabilityContext,
  type AvailabilityContext,
  type AvailabilityStatus,
  type FeeAnchor,
} from "./availability-value";
import {
  buildSeasonBaseline as buildBaselineForAvailability,
  leagueChangeWeightFor,
  leagueStrengthFor,
} from "./valuation";
import { applyTransferOverrides, isLoanFee, transferDestinationRejected } from "./transfer-guard";
import {
  canSpendApiFootball,
  remainingApiFootballBudget,
} from "./api-football-usage";
import {
  LEGACY_API_IDS,
  LEGACY_BY_API_ID,
  OUTSIDE_LEGACY_LEAGUES,
} from "./legacy-links";
import { matchLegacyPlayer } from "./legacy-match";
import {
  buildSearchText,
  clubVisual,
  computeInitials,
  computeShortName,
  nationFlag,
  normalizePosition,
  MLS_LEAGUE_ID,
  SYNC_LEAGUE_BY_ID,
  SYNC_LEAGUES,
  isVisibleLeague,
  type PositionGroup,
  type TopLeague,
} from "./club-meta";
import {
  europeanSeasonYear,
  heuristicSeasonYear,
  parseLeagueSeasonPayload,
} from "./league-season";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { loadCalibratedLeagueStrengths } from "./league-calibration";
import { asNumber, sql, withTransaction } from "./db";
import { getNewsFeed } from "./news";
import { buildSeasonBaseline, computeExchangeXIValue, evaluatePlayerDaily, MODEL_META, stepDailyPrice, usesLegacyDailyMove, MODEL_ROLLOUT_DAYS, type DailyValuationResult, type PriceReset, type RecentFormInput, type SeasonStatSlice, type SourcedNewsInput } from "./valuation";
import { loadPriorSeasonStatsIfNeeded } from "./prior-seasons";
import { repairDisplayedQuotesFromHistory } from "./quote-repair";
import { dayKeyInZone } from "./day-key";
import { apiFootballKey } from "./football";
import { PLAYERS, type Player as LegacyPlayer } from "./players";
import { mapPool, sleep } from "./pool";
import { replaceTrackedFixtures, type TrackedFixtureRow } from "./refresh-state";
import { estimatedMatchEnd, isFinishedStatus, parseKickoff } from "./schedule";
import {
  computeAgeFromBirthDate,
  resolvePlayerAge,
  sanitizeApiAge,
  sanitizeBirthDate,
} from "./player-age";
import { repairInvalidPlayerAges } from "./player-age-repair";
import { invalidateMarketCache } from "./market-cache";

const API_RESERVE = 250;
const SQUAD_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_FIXTURE_CALLS = 400;
const MIN_COMPLETE_UNIVERSE = 4000;
const EXTRA_LEAGUE_IDS = new Set([94, 40, 88, 144]);
const SYNC_LEAGUE_IDS = SYNC_LEAGUES.map((league) => league.id);

const leagueSeasonCache = new Map<number, number>();

type ApiEnvelope<T> = {
  response?: T;
  paging?: { current?: number; total?: number };
  errors?: Record<string, string> | string[];
};

type StandingEntry = {
  rank?: number;
  team?: { id?: number; name?: string; logo?: string };
  points?: number;
  goalsDiff?: number;
  form?: string;
  all?: { played?: number };
};

type StandingsLeague = {
  league?: {
    id?: number;
    name?: string;
    standings?: StandingEntry[][];
  };
};

type ApiPlayersItem = {
  player?: {
    id?: number;
    name?: string;
    firstname?: string;
    lastname?: string;
    age?: number;
    birth?: { date?: string };
    nationality?: string;
    photo?: string;
  };
  statistics?: Array<{
    team?: { id?: number; name?: string; logo?: string };
    league?: { id?: number; name?: string; season?: number };
    games?: {
      appearences?: number | null;
      lineups?: number | null;
      minutes?: number | null;
      number?: number | null;
      position?: string | null;
      rating?: string | number | null;
    };
    goals?: { total?: number | null; assists?: number | null };
    cards?: { yellow?: number | null; yellowred?: number | null; red?: number | null };
  }>;
};

type ApiSquadResponse = {
  team?: { id?: number; name?: string; logo?: string };
  players?: Array<{
    id?: number;
    name?: string;
    age?: number | null;
    number?: number | null;
    position?: string | null;
    photo?: string | null;
  }>;
};

type ApiFixtureItem = {
  fixture?: {
    id?: number;
    date?: string;
    status?: { short?: string };
  };
  league?: { id?: number; name?: string; season?: number };
  teams?: {
    home?: { id?: number; name?: string };
    away?: { id?: number; name?: string };
  };
  goals?: { home?: number | null; away?: number | null };
};

type ApiFixturePlayersTeam = {
  team?: { id?: number; name?: string };
  players?: Array<{
    player?: { id?: number; name?: string; photo?: string };
    statistics?: Array<{
      games?: { minutes?: number | null; rating?: string | number | null; substitute?: boolean | null };
      goals?: { total?: number | null; assists?: number | null };
      cards?: { yellow?: number | null; red?: number | null };
    }>;
  }>;
};

type ApiInjuryItem = {
  player?: { id?: number; name?: string; type?: string; reason?: string };
  fixture?: { date?: string };
  league?: { id?: number; name?: string };
  team?: { id?: number; name?: string };
};

async function apiGet<T>(path: string): Promise<ApiEnvelope<T> | null> {
  const key = apiFootballKey();
  if (!key) return null;
  if (!(await canSpendApiFootball(1))) return null;
  const response = await countedApiFootballFetch(path, 18_000);
  if (!response) return null;
  if (!response.ok) {
    throw new Error(`API-Football ${path} HTTP ${response.status}`);
  }
  const data = (await response.json()) as ApiEnvelope<T>;
  const hasErrors = Array.isArray(data.errors)
    ? data.errors.length > 0
    : Boolean(data.errors && Object.keys(data.errors).length > 0);
  if (hasErrors) {
    console.warn(`[universe] API-Football errors for ${path}:`, JSON.stringify(data.errors));
  }
  return data;
}

const LEGACY_LEAGUE_ID: Record<string, number | null> = {
  "Premier League": 39,
  "La Liga": 140,
  "Serie A": 135,
  Bundesliga: 78,
  "Ligue 1": 61,
  "Primeira Liga": 94,
  Championship: 40,
  Eredivisie: 88,
  "Belgian Pro League": 144,
};

/**
 * Ensures all 48 legacy players exist in the players table with their exact
 * legacy IDs so no existing holdings, trades, or URLs ever break.
 */
let legacySeedDone = false;

export async function seedLegacyPlayersIfNeeded(): Promise<void> {
  if (legacySeedDone) return;
  const asOf = new Date().toISOString().slice(0, 10);
  const existing = await sql<{ id: string }>("select id from players where is_legacy_48 = true");
  const existingIds = new Set(existing.map((r) => r.id));
  const missing = PLAYERS.filter((p) => !existingIds.has(p.id));
  if (missing.length === 0) {
    legacySeedDone = true;
    return;
  }

  for (const p of missing) {
    const { position, positionGroup } = normalizePosition(p.position);
    const leagueId = LEGACY_LEAGUE_ID[p.league] ?? null;
    const age = computeAgeFromBirthDate(p.birthDate, asOf);
    const active = leagueId != null;
    await sql(
      `insert into players (
        id, name, short_name, initials, birth_date, age, nationality, flag,
        position, position_group, club, club_short, club_color, league_id, league,
        active, is_legacy_48, price_valued, current_price, prev_price, search_text
      ) values (
        $1, $2, $3, $4, $5::date, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, true, true, $17, $17, $18
      )
      on conflict (id) do nothing`,
      [
        p.id,
        p.name,
        p.shortName,
        p.initials,
        p.birthDate,
        age,
        p.nation,
        p.flag,
        position,
        positionGroup,
        p.club,
        p.clubShort,
        p.clubColor,
        leagueId,
        p.league,
        active,
        p.marketValueM,
        buildSearchText(p.name, p.club, p.nation),
      ],
    );
  }

  await syncPricesFromPriceHistory();
  await reconcileLegacyPlayers();
  legacySeedDone = true;
}

type ApiLeagueSeasonItem = {
  league?: { id?: number; name?: string };
  seasons?: Array<{ year?: number; start?: string; end?: string; current?: boolean }>;
};

async function seasonForLeague(league: TopLeague): Promise<number> {
  const cached = leagueSeasonCache.get(league.id);
  if (cached) return cached;
  const stored = await sql<{ season: number }>(
    "select season from league_season_state where league_id = $1",
    [league.id],
  ).catch(() => []);
  if (stored[0]?.season) {
    leagueSeasonCache.set(league.id, stored[0].season);
    return stored[0].season;
  }
  return heuristicSeasonYear(league);
}

export async function resolveLeagueSeasons(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  for (const league of SYNC_LEAGUES) {
    if ((await remainingApiFootballBudget()) <= API_RESERVE) break;
    const fallback = heuristicSeasonYear(league);
    const data = await apiGet<ApiLeagueSeasonItem[]>(`/leagues?id=${league.id}`);
    const info = parseLeagueSeasonPayload(league.id, data?.response, today, fallback);
    leagueSeasonCache.set(league.id, info.season);
    await sql(
      `insert into league_season_state (league_id, season, season_start, season_end, verified_at)
       values ($1, $2, $3::date, $4::date, now())
       on conflict (league_id) do update set
         season = excluded.season,
         season_start = excluded.season_start,
         season_end = excluded.season_end,
         verified_at = now()`,
      [league.id, info.season, info.start, info.end],
    ).catch(() => undefined);
    console.log(
      `[universe] ${league.name}: API-Football id=${league.id} season=${info.season}` +
        (info.start ? ` start=${info.start}` : "") +
        (info.end ? ` end=${info.end}` : ""),
    );
    await sleep(80);
  }
}

function flattenStandings(groups: StandingEntry[][]): StandingEntry[] {
  const byTeam = new Map<number, StandingEntry>();
  for (const group of groups) {
    for (const entry of group ?? []) {
      const teamId = entry.team?.id;
      if (!teamId) continue;
      const prev = byTeam.get(teamId);
      if (!prev || (entry.points ?? 0) > (prev.points ?? 0)) byTeam.set(teamId, entry);
    }
  }
  return [...byTeam.values()].sort((a, b) => {
    const pts = (b.points ?? 0) - (a.points ?? 0);
    if (pts !== 0) return pts;
    return (b.goalsDiff ?? 0) - (a.goalsDiff ?? 0);
  });
}

export async function syncStandings(): Promise<number> {
  let updated = 0;
  const seenTeamIds: number[] = [];
  let completedAllLeagues = true;
  for (const league of SYNC_LEAGUES) {
    if ((await remainingApiFootballBudget()) <= API_RESERVE) {
      completedAllLeagues = false;
      break;
    }
    const season = await seasonForLeague(league);
    const data = await apiGet<StandingsLeague[]>(
      `/standings?league=${league.id}&season=${season}`,
    );
    const groups = data?.response?.[0]?.league?.standings ?? [];
    const entries = flattenStandings(groups);
    if (entries.length === 0) completedAllLeagues = false;
    let rank = 0;
    for (const entry of entries) {
      rank += 1;
      const teamId = entry.team?.id;
      const teamName = entry.team?.name?.trim();
      if (!teamId || !teamName) continue;
      seenTeamIds.push(teamId);
      const vis = clubVisual(teamName);
      await sql(
        `insert into teams (
          api_team_id, name, short_name, color, logo_url,
          league_id, league_name, standing_rank, points, played, goals_diff, form, active, updated_at
        ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true, now())
        on conflict (api_team_id) do update set
          name = excluded.name,
          short_name = excluded.short_name,
          color = excluded.color,
          logo_url = coalesce(excluded.logo_url, teams.logo_url),
          league_id = excluded.league_id,
          league_name = excluded.league_name,
          standing_rank = case
            when coalesce(excluded.played, 0) = 0 and coalesce(teams.played, 0) > 0
              then teams.standing_rank
            else excluded.standing_rank
          end,
          points = case
            when coalesce(excluded.played, 0) = 0 and coalesce(teams.played, 0) > 0
              then teams.points
            else excluded.points
          end,
          played = case
            when coalesce(excluded.played, 0) = 0 and coalesce(teams.played, 0) > 0
              then teams.played
            else excluded.played
          end,
          goals_diff = excluded.goals_diff,
          form = excluded.form,
          active = true,
          updated_at = now()`,
        [
          teamId,
          teamName,
          vis.short,
          vis.color,
          entry.team?.logo ?? null,
          league.id,
          league.name,
          rank,
          entry.points ?? null,
          entry.all?.played ?? null,
          entry.goalsDiff ?? null,
          entry.form ?? null,
        ],
      );
      updated += 1;
    }
    await sleep(120);
  }
  if (completedAllLeagues && seenTeamIds.length >= 150) {
    await sql(
      `delete from teams
       where league_id = any($2::int[])
         and not (api_team_id = any($1::int[]))`,
      [seenTeamIds, SYNC_LEAGUE_IDS],
    );
  }
  await sql(
    "update teams set active = false where league_id = $1 and active = true",
    [MLS_LEAGUE_ID],
  );
  await sql(
    "update players set active = false where league_id = $1 and active = true",
    [MLS_LEAGUE_ID],
  );
  if (updated > 0) {
    await sql(
      "update universe_sync_state set last_standings_sync_at = now(), updated_at = now() where singleton = true",
    );
  }
  return updated;
}

type DraftPlayer = {
  apiPlayerId: number;
  name: string;
  fullName?: string | null;
  birthDate: string | null;
  age: number | null;
  nationality: string | null;
  photoUrl: string | null;
  position: string;
  positionGroup: PositionGroup;
  club: string;
  clubShort: string;
  clubColor: string;
  clubLogoUrl: string | null;
  apiTeamId: number;
  leagueId: number;
  league: string;
  shirtNumber: number | null;
  seasonAppearances: number;
  seasonLineups: number | null;
  seasonMinutes: number;
  seasonRating: number | null;
  seasonGoals: number;
  seasonAssists: number;
  seasonYellowCards: number;
  seasonRedCards: number;
};

function findLegacyMatch(
  candidate: DraftPlayer,
  unlinkedLegacy: Map<string, LegacyPlayer>,
): LegacyPlayer | null {
  const known = LEGACY_BY_API_ID.get(candidate.apiPlayerId);
  if (known) return unlinkedLegacy.get(known) ?? null;
  // Reserved verified identities prevent another player with the same nickname
  // from taking a legacy URL (for example, two players named Vitinha).
  const available = [...unlinkedLegacy.values()].filter(
    (legacy) => LEGACY_API_IDS[legacy.id] == null,
  );
  return matchLegacyPlayer(candidate, available);
}

let legacyReconcilePromise: Promise<void> | null = null;
async function reconcileLegacyPlayers(): Promise<void> {
  if (!legacyReconcilePromise) {
    legacyReconcilePromise = withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272744)");
      await tx.query("select reconcile_legacy_players()");
    }).catch((error) => {
      legacyReconcilePromise = null;
      throw error;
    });
  }
  await legacyReconcilePromise;
}

export async function syncSquadsAndSeasonStats(force = false): Promise<{
  skipped: boolean;
  upserted: number;
  completedAllLeagues: boolean;
}> {
  const stateRows = await sql<{ last_squad_sync_at: string | Date | null }>(
    "select last_squad_sync_at from universe_sync_state where singleton = true",
  );
  const countRows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from players where active = true and api_player_id is not null",
  );
  const lastSync = stateRows[0]?.last_squad_sync_at
    ? new Date(stateRows[0].last_squad_sync_at).getTime()
    : 0;
  const activeCount = asNumber(countRows[0]?.cnt ?? 0);

  const leagueCoverage = await sql<{ league_id: number; cnt: string | number }>(
    "select league_id, count(*) as cnt from players where active = true and league_id is not null group by league_id",
  );
  const covered = new Set(leagueCoverage.filter((row) => asNumber(row.cnt) > 0).map((row) => row.league_id));
  const missingLeague = SYNC_LEAGUES.some((league) => !covered.has(league.id));

  if (!force && !missingLeague && activeCount >= MIN_COMPLETE_UNIVERSE && Date.now() - lastSync < SQUAD_REFRESH_MS) {
    return { skipped: true, upserted: 0, completedAllLeagues: true };
  }

  // Load teams from DB
  const teamRows = await sql<{
    api_team_id: number;
    name: string;
    short_name: string;
    color: string;
    logo_url: string | null;
    league_id: number;
    league_name: string;
  }>("select api_team_id, name, short_name, color, logo_url, league_id, league_name from teams");
  const teamById = new Map(teamRows.map((t) => [t.api_team_id, t]));

  // Load already-linked players & unlinked legacy players
  const existingPlayers = await sql<{
    id: string;
    api_player_id: number | null;
    is_legacy_48: boolean;
  }>("select id, api_player_id, is_legacy_48 from players");
  const idByApiPlayerId = new Map<number, string>();
  const linkedLegacyIds = new Set<string>();
  for (const row of existingPlayers) {
    if (row.api_player_id != null) {
      idByApiPlayerId.set(row.api_player_id, row.id);
      if (row.is_legacy_48) linkedLegacyIds.add(row.id);
    }
  }
  const unlinkedLegacy = new Map<string, LegacyPlayer>(
    PLAYERS.filter((p) => !linkedLegacyIds.has(p.id)).map((p) => [p.id, p]),
  );

  const asOf = new Date().toISOString().slice(0, 10);
  const seenApiIds = new Set<number>();
  let totalUpserted = 0;
  let completedAllLeagues = true;

  for (const league of SYNC_LEAGUES) {
    if ((await remainingApiFootballBudget()) <= API_RESERVE) {
      completedAllLeagues = false;
      break;
    }

    const season = await seasonForLeague(league);
    const byApiId = new Map<number, DraftPlayer>();
    const lineupByClub = new Map<string, number>();

    // 1) Page through /players?league=...&season=2026 for full bio + season stats
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages) {
      if ((await remainingApiFootballBudget()) <= API_RESERVE) {
        completedAllLeagues = false;
        break;
      }
      const data = await apiGet<ApiPlayersItem[]>(
        `/players?league=${league.id}&season=${season}&page=${page}`,
      );
      if (!data) {
        completedAllLeagues = false;
        break;
      }
      totalPages = Math.min(data.paging?.total ?? 1, 60);
      for (const item of data.response ?? []) {
        const p = item.player;
        if (!p?.id || !p.name) continue;
        const stat =
          item.statistics?.find((s) => s.league?.id === league.id) ??
          item.statistics?.[0];
        const teamId = stat?.team?.id;
        if (!teamId) continue;
        const pageLineups: StoredLineup[] = [];
        collectLineups(pageLineups, p.id, season, item.statistics?.filter((s) => s.league?.id === league.id));
        for (const l of pageLineups) lineupByClub.set([l.apiPlayerId, l.leagueId, l.teamId].join(":"), l.lineups);
        const teamMeta = teamById.get(teamId);
        const clubName = teamMeta?.name ?? stat?.team?.name ?? "Unknown";
        const vis = teamMeta
          ? { short: teamMeta.short_name, color: teamMeta.color }
          : clubVisual(clubName);
        const { position, positionGroup } = normalizePosition(stat?.games?.position);
        const birthDate = sanitizeBirthDate(p.birth?.date ?? null, asOf);
        const age = resolvePlayerAge({
          birthDate,
          apiAge: p.age,
          asOfDate: asOf,
        });
        const ratingNum =
          stat?.games?.rating != null && stat.games.rating !== ""
            ? Number(stat.games.rating)
            : null;

        byApiId.set(p.id, {
          apiPlayerId: p.id,
          name: p.name.trim(),
          fullName: [p.firstname, p.lastname].filter(Boolean).join(" "),
          birthDate,
          age,
          nationality: p.nationality?.trim() || null,
          photoUrl: p.photo?.trim() || null,
          position,
          positionGroup,
          club: clubName,
          clubShort: vis.short,
          clubColor: vis.color,
          clubLogoUrl: teamMeta?.logo_url ?? stat?.team?.logo ?? null,
          apiTeamId: teamId,
          leagueId: league.id,
          league: league.name,
          shirtNumber: stat?.games?.number ?? null,
          seasonAppearances: Number(stat?.games?.appearences ?? 0) || 0,
          seasonLineups: knownCount(stat?.games?.lineups),
          seasonMinutes: Number(stat?.games?.minutes ?? 0) || 0,
          seasonRating:
            ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0
              ? Math.round(ratingNum * 100) / 100
              : null,
          seasonGoals: Number(stat?.goals?.total ?? 0) || 0,
          seasonAssists: Number(stat?.goals?.assists ?? 0) || 0,
          seasonYellowCards: Number(stat?.cards?.yellow ?? 0) || 0,
          seasonRedCards:
            (Number(stat?.cards?.red ?? 0) || 0) +
            (Number(stat?.cards?.yellowred ?? 0) || 0),
        });
      }
      page += 1;
      await sleep(80);
    }

    // 2) Fetch /players/squads?team={id} for every team in this league to catch
    //    every squad player (including 0-minute players) and current club/shirt number
    const leagueTeams = teamRows.filter((t) => t.league_id === league.id);
    await mapPool(leagueTeams, 3, async (team) => {
      if ((await remainingApiFootballBudget()) <= API_RESERVE) {
        completedAllLeagues = false;
        return;
      }
      const data = await apiGet<ApiSquadResponse[]>(
        `/players/squads?team=${team.api_team_id}`,
      );
      const squad = data?.response?.[0]?.players ?? [];
      for (const sp of squad) {
        if (!sp.id || !sp.name) continue;
        const existing = byApiId.get(sp.id);
        const { position, positionGroup } = normalizePosition(sp.position);
        if (existing) {
          // Squad endpoint reflects current club & shirt number (handles mid-season transfers)
          if (existing.apiTeamId !== team.api_team_id || existing.leagueId !== league.id) {
            existing.seasonLineups =
              lineupByClub.get([sp.id, league.id, team.api_team_id].join(":")) ?? null;
          }
          existing.apiTeamId = team.api_team_id;
          existing.club = team.name;
          existing.clubShort = team.short_name;
          existing.clubColor = team.color;
          existing.clubLogoUrl = team.logo_url ?? existing.clubLogoUrl;
          existing.leagueId = league.id;
          existing.league = league.name;
          if (sp.number != null) existing.shirtNumber = sp.number;
          if (!existing.photoUrl && sp.photo) existing.photoUrl = sp.photo;
          if (existing.age == null) existing.age = sanitizeApiAge(sp.age);
        } else {
          byApiId.set(sp.id, {
            apiPlayerId: sp.id,
            name: sp.name.trim(),
            birthDate: null,
            age: sanitizeApiAge(sp.age),
            nationality: null,
            photoUrl: sp.photo?.trim() || null,
            position,
            positionGroup,
            club: team.name,
            clubShort: team.short_name,
            clubColor: team.color,
            clubLogoUrl: team.logo_url,
            apiTeamId: team.api_team_id,
            leagueId: league.id,
            league: league.name,
            shirtNumber: sp.number ?? null,
            seasonAppearances: 0,
            seasonLineups: lineupByClub.get([sp.id, league.id, team.api_team_id].join(":")) ?? null,
            seasonMinutes: 0,
            seasonRating: null,
            seasonGoals: 0,
            seasonAssists: 0,
            seasonYellowCards: 0,
            seasonRedCards: 0,
          });
        }
      }
      await sleep(80);
    });

    // Persist every club's lineup count, including previous clubs of transferred players.
    const storedLineups: StoredLineup[] = [];
    for (const [key, lineups] of lineupByClub) {
      const [apiPlayerId, leagueId, teamId] = key.split(":").map(Number);
      storedLineups.push({ apiPlayerId: apiPlayerId!, season, leagueId: leagueId!, teamId: teamId!, lineups });
    }
    await saveLineups(storedLineups);

    // 3) Upsert all players for this league in chunks
    const drafts = [...byApiId.values()];
    for (const draft of drafts) {
      seenApiIds.add(draft.apiPlayerId);
      let playerId = idByApiPlayerId.get(draft.apiPlayerId);
      let matchedLegacy: LegacyPlayer | null = null;
      if (!playerId) {
        matchedLegacy = findLegacyMatch(draft, unlinkedLegacy);
        if (matchedLegacy) {
          playerId = matchedLegacy.id;
          unlinkedLegacy.delete(matchedLegacy.id);
          idByApiPlayerId.set(draft.apiPlayerId, playerId);
        } else {
          playerId = `p-${draft.apiPlayerId}`;
          idByApiPlayerId.set(draft.apiPlayerId, playerId);
        }
      }

      const displayName = matchedLegacy ? matchedLegacy.name : draft.name;
      const shortName = matchedLegacy ? matchedLegacy.shortName : computeShortName(draft.name);
      const initials = matchedLegacy ? matchedLegacy.initials : computeInitials(displayName);
      const flag = nationFlag(draft.nationality) || matchedLegacy?.flag || "";
      const pos = matchedLegacy ? matchedLegacy.position : draft.position;
      if (draft.seasonLineups == null && (draft.seasonAppearances > 0 || draft.seasonMinutes > 0)) {
        draft.seasonLineups = await resolveLineups({
          playerId,
          teamId: draft.apiTeamId,
          leagueId: draft.leagueId,
          season,
          appearances: draft.seasonAppearances,
          minutes: draft.seasonMinutes,
        });
      }
      const posGroup = matchedLegacy
        ? normalizePosition(matchedLegacy.position).positionGroup
        : draft.positionGroup;

      await sql(
        `insert into players (
          id, api_player_id, name, short_name, initials, birth_date, age,
          nationality, flag, position, position_group, club, club_short, club_color,
          club_logo_url, photo_url, api_team_id, league_id, league, shirt_number,
          active, season_appearances, season_lineups, season_minutes, season_rating,
          season_goals, season_assists, season_yellow_cards, season_red_cards,
          search_text, squad_updated_at, stats_updated_at
        ) values (
          $1, $2, $3, $4, $5, $6::date, $7,
          $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18, $19, $20,
          true, $21, $22, $23, $24,
          $25, $26, $27, $28,
          $29, now(), now()
        )
        on conflict (id) do update set
          api_player_id = excluded.api_player_id,
          name = case when players.is_legacy_48 then players.name else excluded.name end,
          short_name = case when players.is_legacy_48 then players.short_name else excluded.short_name end,
          birth_date = coalesce(excluded.birth_date, players.birth_date),
          age = case
            when excluded.age between 15 and 45 then excluded.age
            when players.age between 15 and 45 then players.age
            else null
          end,
          nationality = coalesce(excluded.nationality, players.nationality),
          flag = case when excluded.flag <> '' then excluded.flag else players.flag end,
          position = case when players.is_legacy_48 then players.position else excluded.position end,
          position_group = excluded.position_group,
          club = excluded.club,
          club_short = excluded.club_short,
          club_color = excluded.club_color,
          club_logo_url = coalesce(excluded.club_logo_url, players.club_logo_url),
          photo_url = coalesce(excluded.photo_url, players.photo_url),
          api_team_id = excluded.api_team_id,
          league_id = excluded.league_id,
          league = excluded.league,
          shirt_number = coalesce(excluded.shirt_number, players.shirt_number),
          active = true,
          season_appearances = greatest(excluded.season_appearances, 0),
          season_lineups = case
            when excluded.season_lineups is not null then greatest(excluded.season_lineups, 0)
            when players.api_team_id = excluded.api_team_id
              and players.league_id = excluded.league_id
              and players.season_lineups is not null
              and (
                players.season_lineups > 0
                or exists (
                  select 1 from player_club_lineups l
                  where l.api_player_id = players.api_player_id
                    and l.team_id = players.api_team_id
                    and l.league_id = players.league_id
                    and l.season = ${Number(season)}
                    and l.lineups = 0
                )
                or exists (
                  select 1 from player_lineup_checks c
                  where c.player_id = players.id
                    and c.team_id = players.api_team_id
                    and c.league_id = players.league_id
                    and c.season = ${Number(season)}
                )
              )
            then players.season_lineups
            else null
          end,
          season_minutes = greatest(excluded.season_minutes, 0),
          season_rating = coalesce(excluded.season_rating, players.season_rating),
          season_goals = greatest(excluded.season_goals, 0),
          season_assists = greatest(excluded.season_assists, 0),
          season_yellow_cards = greatest(excluded.season_yellow_cards, 0),
          season_red_cards = greatest(excluded.season_red_cards, 0),
          search_text = excluded.search_text,
          squad_updated_at = now(),
          stats_updated_at = now()`,
        [
          playerId,
          draft.apiPlayerId,
          displayName,
          shortName,
          initials,
          draft.birthDate ?? matchedLegacy?.birthDate ?? null,
          draft.age,
          draft.nationality ?? matchedLegacy?.nation ?? null,
          flag,
          pos,
          posGroup,
          draft.club,
          draft.clubShort,
          draft.clubColor,
          draft.clubLogoUrl,
          draft.photoUrl,
          draft.apiTeamId,
          draft.leagueId,
          draft.league,
          draft.shirtNumber,
          draft.seasonAppearances,
          draft.seasonLineups,
          draft.seasonMinutes,
          draft.seasonRating,
          draft.seasonGoals,
          draft.seasonAssists,
          draft.seasonYellowCards,
          draft.seasonRedCards,
          buildSearchText(displayName, draft.club, draft.nationality ?? matchedLegacy?.nation ?? null),
        ],
      );
      totalUpserted += 1;
    }
    console.log(`[universe] ${league.name}: upserted ${drafts.length} squad players`);
  }

  // Only deactivate departed players if every tradeable league finished cleanly
  if (completedAllLeagues && seenApiIds.size >= MIN_COMPLETE_UNIVERSE) {
    const seenList = [...seenApiIds];
    await sql(
      `update players
       set active = false
       where active = true
         and (api_player_id is null or not (api_player_id = any($1::int[])))`,
      [seenList],
    );
    await sql(
      "update universe_sync_state set last_squad_sync_at = now(), updated_at = now() where singleton = true",
    );
  }

  return { skipped: false, upserted: totalUpserted, completedAllLeagues };
}

/** Backfill completed prior seasons used by the 50/30/20 baseline. */
export async function syncPriorSeasonStatsForUniverse(): Promise<number> {
  let upserted = 0;
  for (const league of SYNC_LEAGUES) {
    const current = await seasonForLeague(league);
    const depth = EXTRA_LEAGUE_IDS.has(league.id) ? 5 : 2;
    for (let offset = 1; offset <= depth; offset += 1) {
      const season = current - offset;
      const existing = await sql<{ cnt: string | number }>(
        "select count(*) as cnt from player_season_stats where league_id = $1 and season = $2",
        [league.id, season],
      );
      if (asNumber(existing[0]?.cnt ?? 0) >= 200) continue;
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages) {
        if ((await remainingApiFootballBudget()) <= API_RESERVE) return upserted;
        const data = await apiGet<ApiPlayersItem[]>(
          `/players?league=${league.id}&season=${season}&page=${page}`,
        );
        if (!data) return upserted;
        totalPages = Math.min(data.paging?.total ?? 1, 60);
        for (const item of data.response ?? []) {
          const apiPlayerId = item.player?.id;
          if (!apiPlayerId) continue;
          const stat =
            item.statistics?.find((s) => s.league?.id === league.id) ??
            item.statistics?.[0];
          if (!stat) continue;
          const ratingNum =
            stat.games?.rating != null && stat.games.rating !== ""
              ? Number(stat.games.rating)
              : null;
          await sql(
            `insert into player_season_stats
               (api_player_id, season, league_id, team_id, appearances, minutes, rating, goals, assists, team_played)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             on conflict (api_player_id, season) do update set
               league_id = excluded.league_id,
               team_id = excluded.team_id,
               appearances = excluded.appearances,
               minutes = excluded.minutes,
               rating = coalesce(excluded.rating, player_season_stats.rating),
               goals = excluded.goals,
               assists = excluded.assists`,
            [
              apiPlayerId,
              season,
              league.id,
              stat.team?.id ?? null,
              Number(stat.games?.appearences ?? 0) || 0,
              Number(stat.games?.minutes ?? 0) || 0,
              ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0
                ? Math.round(ratingNum * 100) / 100
                : null,
              Number(stat.goals?.total ?? 0) || 0,
              Number(stat.goals?.assists ?? 0) || 0,
              null,
            ],
          );
          upserted += 1;
        }
        page += 1;
        await sleep(80);
      }
    }
  }
  return upserted;
}

export async function syncFixturesAndMatchStats(
  maxFixtureCalls = DEFAULT_MAX_FIXTURE_CALLS,
): Promise<{ fixturesSynced: number; playerStatsFetched: number; pendingRemaining: number }> {
  let fixturesSynced = 0;
  const tracked: TrackedFixtureRow[] = [];
  const nowMs = Date.now();
  const upcomingCutoffMs = nowMs + 7 * 24 * 60 * 60 * 1000;
  const recentCutoffMs = nowMs - 24 * 60 * 60 * 1000;

  for (const league of SYNC_LEAGUES) {
    if ((await remainingApiFootballBudget()) <= API_RESERVE) break;
    const season = await seasonForLeague(league);
    const data = await apiGet<ApiFixtureItem[]>(
      `/fixtures?league=${league.id}&season=${season}`,
    );
    const items = data?.response ?? [];
    for (const item of items) {
      const fId = item.fixture?.id;
      const homeId = item.teams?.home?.id;
      const awayId = item.teams?.away?.id;
      const homeName = item.teams?.home?.name?.trim();
      const awayName = item.teams?.away?.name?.trim();
      const status = item.fixture?.status?.short?.trim() || "NS";
      if (!fId || !homeId || !awayId || !homeName || !awayName) continue;
      const kickoffIso = item.fixture?.date ?? null;
      const matchDate = kickoffIso ? kickoffIso.slice(0, 10) : null;

      await sql(
        `insert into fixtures (
          api_fixture_id, league_id, league_name, season, kickoff_at, match_date,
          status, home_team_id, home_team_name, away_team_id, away_team_name,
          home_goals, away_goals, updated_at
        ) values ($1, $2, $3, $4, $5::timestamptz, $6::date, $7, $8, $9, $10, $11, $12, $13, now())
        on conflict (api_fixture_id) do update set
          kickoff_at = excluded.kickoff_at,
          match_date = excluded.match_date,
          status = excluded.status,
          home_goals = excluded.home_goals,
          away_goals = excluded.away_goals,
          updated_at = now()`,
        [
          fId,
          league.id,
          league.name,
          season,
          kickoffIso,
          matchDate,
          status,
          homeId,
          homeName,
          awayId,
          awayName,
          item.goals?.home ?? null,
          item.goals?.away ?? null,
        ],
      );
      fixturesSynced += 1;

      if (kickoffIso && !isFinishedStatus(status)) {
        const kickoff = parseKickoff(kickoffIso);
        if (kickoff) {
          const koMs = kickoff.getTime();
          if (koMs >= recentCutoffMs && koMs <= upcomingCutoffMs) {
            tracked.push({
              fixtureKey: `api:${fId}`,
              source: "api-football",
              kickoffAt: kickoff.toISOString(),
              estimatedEndAt: estimatedMatchEnd(kickoff).toISOString(),
              homeTeam: homeName,
              awayTeam: awayName,
              status,
            });
          }
        }
      }
    }
    await sleep(100);
  }

  if (tracked.length > 0) {
    await replaceTrackedFixtures(tracked).catch(() => undefined);
  }

  // Fetch /fixtures/players for newest finished fixtures that haven't been cached yet
  const remaining = await remainingApiFootballBudget();
  const budgetForFixtures = Math.max(0, Math.min(maxFixtureCalls, remaining - API_RESERVE));
  let playerStatsFetched = 0;

  if (budgetForFixtures > 0) {
    const pending = await sql<{
      api_fixture_id: number;
      league_id: number;
      match_date: string | Date;
      home_team_id: number;
      home_team_name: string;
      away_team_id: number;
      away_team_name: string;
      home_goals: number | null;
      away_goals: number | null;
    }>(
      `select api_fixture_id, league_id, match_date, home_team_id, home_team_name,
              away_team_id, away_team_name, home_goals, away_goals
       from fixtures
       where status in ('FT', 'AET', 'PEN') and players_fetched = false and match_date is not null
         and league_id = any($2::int[])
       order by match_date desc, api_fixture_id desc
       limit $1`,
      [budgetForFixtures, SYNC_LEAGUE_IDS],
    );

    await mapPool(pending, 3, async (fx) => {
      if ((await remainingApiFootballBudget()) <= API_RESERVE) return;
      const data = await apiGet<ApiFixturePlayersTeam[]>(
        `/fixtures/players?fixture=${fx.api_fixture_id}`,
      );
      if (!data) return;
      const matchDate =
        fx.match_date instanceof Date
          ? fx.match_date.toISOString().slice(0, 10)
          : String(fx.match_date).slice(0, 10);
      const score =
        fx.home_goals != null && fx.away_goals != null
          ? ` (${fx.home_goals}-${fx.away_goals})`
          : "";
      const fixtureLabel = `${fx.home_team_name} vs ${fx.away_team_name}${score}`;

      for (const teamBlock of data.response ?? []) {
        const teamId = teamBlock.team?.id ?? 0;
        const opponentName =
          teamId === fx.home_team_id ? fx.away_team_name : fx.home_team_name;
        for (const entry of teamBlock.players ?? []) {
          const apiPid = entry.player?.id;
          if (!apiPid) continue;
          const st = entry.statistics?.[0];
          const minsRaw = st?.games?.minutes;
          const minutes = typeof minsRaw === "number" && Number.isFinite(minsRaw) ? minsRaw : null;
          const played = minutes != null && minutes > 0;
          const ratingRaw = st?.games?.rating;
          const ratingNum =
            ratingRaw != null && ratingRaw !== "" && ratingRaw !== "–"
              ? Number(ratingRaw)
              : null;
          const rating =
            played && ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0
              ? Math.round(ratingNum * 100) / 100
              : null;

          await sql(
            `insert into player_match_stats (
              api_fixture_id, api_player_id, api_team_id, match_date, league_id,
              opponent_name, fixture_label, minutes, rating, goals, assists,
              yellow_cards, red_cards, played, source, started
            ) values ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'API-Football', $15)
            on conflict (api_fixture_id, api_player_id) do update
              set started = coalesce(excluded.started, player_match_stats.started)`,
            [
              fx.api_fixture_id,
              apiPid,
              teamId,
              matchDate,
              fx.league_id,
              opponentName,
              fixtureLabel,
              minutes,
              rating,
              Number(st?.goals?.total ?? 0) || 0,
              Number(st?.goals?.assists ?? 0) || 0,
              Number(st?.cards?.yellow ?? 0) || 0,
              Number(st?.cards?.red ?? 0) || 0,
              played,
              startedFromSubstitute(st?.games?.substitute),
            ],
          );
        }
      }

      await sql(
        "update fixtures set players_fetched = true, players_fetched_at = now() where api_fixture_id = $1",
        [fx.api_fixture_id],
      );
      playerStatsFetched += 1;
      await sleep(70);
    });
  }

  // Link player_match_stats.player_id -> players.id and refresh recent-5 form
  await sql(`
    update player_match_stats s
    set player_id = p.id
    from players p
    where s.player_id is null and p.api_player_id = s.api_player_id
  `);

  await sql(`
    with recent as (
      select
        api_player_id,
        rating,
        row_number() over (partition by api_player_id order by match_date desc, api_fixture_id desc) as rn
      from player_match_stats
      where played = true
    ),
    agg as (
      select
        api_player_id,
        count(*)::int as games_cnt,
        round(avg(rating)::numeric, 2) as avg_rating
      from recent
      where rn <= 5
      group by api_player_id
    )
    update players p
    set recent_avg_rating = a.avg_rating,
        recent_games_count = a.games_cnt,
        stats_updated_at = now()
    from agg a
    where p.api_player_id = a.api_player_id
  `);

  const pendingCountRows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from fixtures where status in ('FT', 'AET', 'PEN') and players_fetched = false and league_id = any($1::int[])",
    [SYNC_LEAGUE_IDS],
  );
  await sql(
    "update universe_sync_state set last_fixtures_sync_at = now(), updated_at = now() where singleton = true",
  );

  return {
    fixturesSynced,
    playerStatsFetched,
    pendingRemaining: asNumber(pendingCountRows[0]?.cnt ?? 0),
  };
}

export async function syncInjuries(): Promise<number> {
  let count = 0;
  for (const league of SYNC_LEAGUES) {
    if ((await remainingApiFootballBudget()) <= API_RESERVE) break;
    const season = await seasonForLeague(league);
    const data = await apiGet<ApiInjuryItem[]>(
      `/injuries?league=${league.id}&season=${season}`,
    );
    const items = data?.response ?? [];
    // Keep most recent entry per player in this league (last 30 days only so old resolved injuries don't linger)
    const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const latestByPlayer = new Map<
      number,
      { type: string; reason: string; date: string | null; fixtureLabel: string | null }
    >();
    for (const item of items) {
      const apiPid = item.player?.id;
      if (!apiPid) continue;
      const dateIso = item.fixture?.date ?? null;
      const dateMs = dateIso ? Date.parse(dateIso) : NaN;
      if (Number.isFinite(dateMs) && dateMs < cutoffMs) continue;
      const dateStr = dateIso ? dateIso.slice(0, 10) : null;
      const prev = latestByPlayer.get(apiPid);
      if (!prev || (dateStr ?? "") > (prev.date ?? "")) {
        latestByPlayer.set(apiPid, {
          type: item.player?.type?.trim() || "Injury",
          reason: item.player?.reason?.trim() || "Unavailable",
          date: dateStr,
          fixtureLabel: item.team?.name ? `${item.team.name} (${league.name})` : league.name,
        });
      }
    }

    await sql("delete from player_injuries where league_id = $1", [league.id]);
    for (const [apiPid, inj] of latestByPlayer) {
      await sql(
        `insert into player_injuries (
          api_player_id, league_id, injury_type, reason, fixture_label, injury_date, source, updated_at
        ) values ($1, $2, $3, $4, $5, $6::date, 'API-Football', now())
        on conflict (api_player_id, league_id) do update set
          injury_type = excluded.injury_type,
          reason = excluded.reason,
          fixture_label = excluded.fixture_label,
          injury_date = excluded.injury_date,
          updated_at = now()`,
        [apiPid, league.id, inj.type, inj.reason, inj.fixtureLabel, inj.date],
      );
      count += 1;
    }
    await sleep(100);
  }

  await sql(`
    update player_injuries i
    set player_id = p.id
    from players p
    where p.api_player_id = i.api_player_id
  `);

  await sql(`
    update players p
    set injured = coalesce(i.has_inj, false),
        injury_reason = i.reason,
        injury_date = i.injury_date
    from (
      select p2.id,
             (i2.api_player_id is not null) as has_inj,
             i2.reason,
             i2.injury_date
      from players p2
      left join lateral (
        select api_player_id, reason, injury_date
        from player_injuries
        where api_player_id = p2.api_player_id
        order by injury_date desc nulls last
        limit 1
      ) i2 on true
    ) i
    where p.id = i.id
  `);

  await sql(
    "update universe_sync_state set last_injuries_sync_at = now(), updated_at = now() where singleton = true",
  );
  return count;
}

/**
 * Syncs players.current_price / prev_price / change_pct / week_change_pct / spark
 * from stored price_history rows, plus 7-day traded volume from trades.
 */
export async function syncPricesFromPriceHistory(): Promise<void> {
  await sql(`
    with ranked as (
      select
        player_id,
        price,
        change_pct,
        price_date,
        row_number() over (partition by player_id order by price_date desc) as rn
      from price_history
    ),
    latest as (
      select
        player_id,
        max(case when rn = 1 then price end) as cur_price,
        max(case when rn = 2 then price end) as prev_price,
        max(case when rn = 1 then change_pct end) as cur_change,
        max(case when rn = 8 then price end) as week_price,
        jsonb_agg(price::float8 order by price_date asc) filter (where rn <= 14) as spark
      from ranked
      where rn <= 14
      group by player_id
    )
    update players p
    set price_valued = true,
        current_price = l.cur_price,
        prev_price = coalesce(l.prev_price, l.cur_price),
        change_pct = coalesce(l.cur_change, 0),
        week_change_pct = case
          when l.week_price is not null and l.week_price > 0
            then round(((l.cur_price - l.week_price) / l.week_price * 100)::numeric, 2)
          else 0
        end,
        spark = coalesce(l.spark, '[]'::jsonb)
    from latest l
    where p.id = l.player_id and l.cur_price is not null
  `);

  await sql(`
    with vol as (
      select t.player_id, coalesce(sum(t.total), 0)::numeric(18, 6) as vol_7d
      from trades t
      join users u on u.id = t.user_id
      where t.created_at >= now() - interval '7 days'
        and u.is_bot = false
      group by t.player_id
    )
    update players p
    set traded_volume_7d = coalesce(v.vol_7d, 0)
    from (
      select p2.id, v2.vol_7d
      from players p2
      left join vol v2 on v2.player_id = p2.id
    ) v
    where p.id = v.id
  `);
}

const SYNC_STEPS = [
  "started",
  "seasons",
  "standings",
  "squads",
  "prior_seasons",
  "fixtures",
  "injuries",
  "valuations",
  "complete",
] as const;

type SyncStep = (typeof SYNC_STEPS)[number];

export type UniverseSyncState = {
  last_squad_sync_at: string | Date | null;
  last_standings_sync_at: string | Date | null;
  last_fixtures_sync_at: string | Date | null;
  last_injuries_sync_at: string | Date | null;
  sync_run_started_at: string | Date | null;
  sync_run_step: string | null;
  last_sync_completed_at: string | Date | null;
  last_calibration_at: string | Date | null;
};

function syncStepIndex(step: string | null | undefined): number {
  if (!step) return -1;
  return SYNC_STEPS.indexOf(step as SyncStep);
}

function syncStepDone(current: string | null | undefined, step: SyncStep): boolean {
  return syncStepIndex(current) >= syncStepIndex(step);
}

export async function readUniverseSyncState(): Promise<UniverseSyncState | null> {
  const rows = await sql<UniverseSyncState>(
    `select last_squad_sync_at, last_standings_sync_at, last_fixtures_sync_at, last_injuries_sync_at,
            sync_run_started_at, sync_run_step, last_sync_completed_at, last_calibration_at
     from universe_sync_state where singleton = true`,
  ).catch(() => []);
  return rows[0] ?? null;
}

async function markSyncStep(step: SyncStep, started = false): Promise<void> {
  if (started) {
    await sql(
      `update universe_sync_state
       set sync_run_started_at = now(), sync_run_step = $1, updated_at = now()
       where singleton = true`,
      [step],
    );
    return;
  }
  await sql(
    `update universe_sync_state
     set sync_run_step = $1, updated_at = now()
     where singleton = true`,
    [step],
  );
}

async function finishSyncRun(): Promise<void> {
  await sql(
    `update universe_sync_state
     set sync_run_step = 'complete',
         last_sync_completed_at = now(),
         updated_at = now()
     where singleton = true`,
  );
}

export async function runUniverseSync(options?: {
  forceSquads?: boolean;
  maxFixtureCalls?: number;
}): Promise<{
  standingsTeams: number;
  squadsUpserted: number;
  fixturesSynced: number;
  matchStatsFetched: number;
  pendingFixtures: number;
  injuriesSynced: number;
}> {
  await seedLegacyPlayersIfNeeded();
  if (!apiFootballKey()) {
    return {
      standingsTeams: 0,
      squadsUpserted: 0,
      fixturesSynced: 0,
      matchStatsFetched: 0,
      pendingFixtures: 0,
      injuriesSynced: 0,
    };
  }

  const previous = await readUniverseSyncState();
  const resume =
    Boolean(previous?.sync_run_step) && previous?.sync_run_step !== "complete";
  const completedStep = resume ? previous?.sync_run_step ?? null : null;
  if (!resume) {
    await markSyncStep("started", true);
  } else {
    console.log(`[universe] resuming interrupted sync from step ${completedStep}`);
  }

  if (!syncStepDone(completedStep, "seasons")) {
    await resolveLeagueSeasons();
    await markSyncStep("seasons");
  }
  let standingsTeams = 0;
  if (!syncStepDone(completedStep, "standings")) {
    standingsTeams = await syncStandings();
    await markSyncStep("standings");
  }
  let squads = { skipped: true, upserted: 0, completedAllLeagues: true };
  if (!syncStepDone(completedStep, "squads")) {
    squads = await syncSquadsAndSeasonStats(options?.forceSquads ?? false);
    await markSyncStep("squads");
  }
  if (!syncStepDone(completedStep, "prior_seasons")) {
    const priorUpserted = await syncPriorSeasonStatsForUniverse();
    console.log(`[universe] prior-season stats upserted ${priorUpserted} rows across ${SYNC_LEAGUES.length} leagues`);
    await markSyncStep("prior_seasons");
  }
  let fixtures = { fixturesSynced: 0, playerStatsFetched: 0, pendingRemaining: 0 };
  if (!syncStepDone(completedStep, "fixtures")) {
    fixtures = await syncFixturesAndMatchStats(
      options?.maxFixtureCalls ?? DEFAULT_MAX_FIXTURE_CALLS,
    );
    await markSyncStep("fixtures");
  } else {
    const pendingCountRows = await sql<{ cnt: string | number }>(
      "select count(*) as cnt from fixtures where status in ('FT', 'AET', 'PEN') and players_fetched = false and league_id = any($1::int[])",
      [SYNC_LEAGUE_IDS],
    );
    fixtures.pendingRemaining = asNumber(pendingCountRows[0]?.cnt ?? 0);
    if (fixtures.pendingRemaining > 0) {
      fixtures = await syncFixturesAndMatchStats(
        options?.maxFixtureCalls ?? DEFAULT_MAX_FIXTURE_CALLS,
      );
    }
  }
  let injuriesSynced = 0;
  if (!syncStepDone(completedStep, "injuries")) {
    injuriesSynced = await syncInjuries();
    await markSyncStep("injuries");
  }
  if (!syncStepDone(completedStep, "valuations")) {
    await publishDailyValuations();
    await markSyncStep("valuations");
  }
  await finishSyncRun();

  console.log(
    `[universe] sync complete: teams=${standingsTeams}, squads=${squads.upserted} (skipped=${squads.skipped}), fixtures=${fixtures.fixturesSynced}, matchStats=${fixtures.playerStatsFetched} (pending=${fixtures.pendingRemaining}), injuries=${injuriesSynced}`,
  );

  return {
    standingsTeams,
    squadsUpserted: squads.upserted,
    fixturesSynced: fixtures.fixturesSynced,
    matchStatsFetched: fixtures.playerStatsFetched,
    pendingFixtures: fixtures.pendingRemaining,
    injuriesSynced,
  };
}

let outsideSyncPromise: Promise<void> | null = null;
let outsideLastAttempt = 0;

/** Refresh legacy players whose current clubs are outside the tradeable universe. */
export async function syncOutsideLegacyPlayers(): Promise<void> {
  if (outsideSyncPromise) return outsideSyncPromise;
  outsideSyncPromise = doSyncOutsideLegacyPlayers().finally(() => {
    outsideSyncPromise = null;
  });
  return outsideSyncPromise;
}

async function doSyncOutsideLegacyPlayers(): Promise<void> {
  if (!apiFootballKey()) return;
  const ids = Object.keys(OUTSIDE_LEGACY_LEAGUES);
  const rows = await sql<{
    id: string;
    api_player_id: number | null;
    league_id: number | null;
    squad_updated_at: string | Date | null;
  }>(
    "select id, api_player_id, league_id, squad_updated_at from players where id = any($1::text[]) and merged_into is null",
    [ids],
  );
  const due = rows.filter((r) => {
    if (!r.squad_updated_at) return true;
    const elapsed = Date.now() - new Date(r.squad_updated_at).getTime();
    if (SYNC_LEAGUE_BY_ID.has(r.league_id ?? -1)) return elapsed >= SQUAD_REFRESH_MS;
    return elapsed >= 10 * 60 * 60 * 1000;
  });
  if (due.length === 0) return;
  if (Date.now() - outsideLastAttempt < 10 * 60 * 1000) return;
  outsideLastAttempt = Date.now();

  const asOf = new Date().toISOString().slice(0, 10);
  const fetchedLeagues = new Set<number>();
  for (const row of due) {
    const legacy = PLAYERS.find((p) => p.id === row.id);
    if (!legacy || row.api_player_id == null) continue;
    try {
      const data = await apiGet<ApiPlayersItem[]>(
        "/players?id=" + row.api_player_id + "&season=" + europeanSeasonYear(),
      );
      const item = data?.response?.find((x) => x.player?.id === row.api_player_id);
      const birth = item?.player?.birth?.date;
      if (!item?.player || (birth && birth !== legacy.birthDate)) {
        console.warn("[universe] outside legacy data missing or mismatched for " + row.id);
        continue;
      }
      const domesticIds = new Set<number>([
        ...SYNC_LEAGUES.map((l) => l.id),
        OUTSIDE_LEGACY_LEAGUES[row.id]!,
      ]);
      const candidates = (item.statistics ?? [])
        .filter((st) => st.team?.id && st.league?.id != null && domesticIds.has(st.league.id))
        .sort((a, b) => Number(b.games?.minutes ?? 0) - Number(a.games?.minutes ?? 0));
      const stat = candidates[0];
      if (!stat?.team?.id || stat.league?.id == null) {
        console.warn("[universe] no domestic league data for " + row.id);
        continue;
      }
      const leagueId = stat.league.id;
      const teamId = stat.team.id;

      if (!fetchedLeagues.has(leagueId)) {
        fetchedLeagues.add(leagueId);
        const standings = await apiGet<StandingsLeague[]>(
          "/standings?league=" + leagueId + "&season=" + (SYNC_LEAGUE_BY_ID.get(leagueId) ? await seasonForLeague(SYNC_LEAGUE_BY_ID.get(leagueId)!) : europeanSeasonYear()),
        );
        const groups = standings?.response?.[0]?.league?.standings ?? [];
        const entries = [...new Map(
          groups.flat().filter((e) => e.team?.id).map((e) => [e.team!.id!, e]),
        ).values()];
        for (const entry of entries) {
          const name = entry.team?.name?.trim();
          if (!entry.team?.id || !name) continue;
          const vis = clubVisual(name);
          await sql(
            "insert into teams (" +
            "api_team_id, name, short_name, color, logo_url, league_id, league_name, " +
            "standing_rank, points, played, goals_diff, form, updated_at) " +
            "values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()) " +
            "on conflict (api_team_id) do update set " +
            "name=excluded.name, short_name=excluded.short_name, color=excluded.color, " +
            "logo_url=coalesce(excluded.logo_url,teams.logo_url), " +
            "league_id=excluded.league_id, league_name=excluded.league_name, " +
            "standing_rank=case when coalesce(excluded.played,0)=0 and coalesce(teams.played,0)>0 then teams.standing_rank else excluded.standing_rank end, " +
            "points=case when coalesce(excluded.played,0)=0 and coalesce(teams.played,0)>0 then teams.points else excluded.points end, " +
            "played=case when coalesce(excluded.played,0)=0 and coalesce(teams.played,0)>0 then teams.played else excluded.played end, " +
            "goals_diff=excluded.goals_diff, " +
            "form=excluded.form, updated_at=now()",
            [
              entry.team.id, name, vis.short, vis.color, entry.team.logo ?? null,
              leagueId, stat.league.name ?? legacy.league,
              entry.rank ?? null, entry.points ?? null, entry.all?.played ?? null,
              entry.goalsDiff ?? null, entry.form ?? null,
            ],
          );
        }
      }

      const outsideLineups: StoredLineup[] = [];
      collectLineups(outsideLineups, row.api_player_id, europeanSeasonYear(), item.statistics);
      await saveLineups(outsideLineups);
      let outsideLineup = knownCount(stat.games?.lineups);
      if (outsideLineup == null) {
        outsideLineup = await resolveLineups({
          playerId: row.id,
          teamId,
          leagueId,
          season: europeanSeasonYear(),
          appearances: Number(stat.games?.appearences ?? 0) || 0,
          minutes: Number(stat.games?.minutes ?? 0) || 0,
        });
      }
      const club = stat.team.name ?? legacy.club;
      const vis = clubVisual(club);
      const nationality = item.player.nationality?.trim() || legacy.nation;
      const rating = stat.games?.rating != null && stat.games.rating !== ""
        ? Number(stat.games.rating) : null;
      const { positionGroup } = normalizePosition(stat.games?.position ?? legacy.position);
      await sql(
        "update players set " +
        "birth_date=$2::date, age=$3, nationality=$4, flag=$5, " +
        "club=$6, club_short=$7, club_color=$8, " +
        "club_logo_url=coalesce($9,club_logo_url), photo_url=coalesce($10,photo_url), " +
        "api_team_id=$11, league_id=$12, league=$13, " +
        "shirt_number=coalesce($14,shirt_number), position_group=$15, " +
        "season_appearances=$16, season_lineups=$17, season_minutes=$18, " +
        "season_rating=$19, season_goals=$20, season_assists=$21, " +
        "season_yellow_cards=$22, season_red_cards=$23, " +
        "search_text=$24, squad_updated_at=now(), stats_updated_at=now(), active=$25 " +
        "where id=$1 and merged_into is null",
        [
          row.id, legacy.birthDate, computeAgeFromBirthDate(legacy.birthDate, asOf),
          nationality, nationFlag(nationality) || legacy.flag,
          club, vis.short, vis.color, stat.team.logo ?? null, item.player.photo ?? null,
          teamId, leagueId, stat.league.name ?? legacy.league,
          stat.games?.number ?? null, positionGroup,
          Number(stat.games?.appearences ?? 0) || 0,
          outsideLineup,
          Number(stat.games?.minutes ?? 0) || 0,
          rating != null && Number.isFinite(rating) && rating > 0 ? Math.round(rating*100)/100 : null,
          Number(stat.goals?.total ?? 0) || 0,
          Number(stat.goals?.assists ?? 0) || 0,
          Number(stat.cards?.yellow ?? 0) || 0,
          (Number(stat.cards?.red ?? 0) || 0) + (Number(stat.cards?.yellowred ?? 0) || 0),
          buildSearchText(legacy.name, club, nationality),
          SYNC_LEAGUE_BY_ID.has(leagueId),
        ],
      );
    } catch (error) {
      console.warn(
        "[universe] outside legacy sync failed for " + row.id + ":",
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

export function isTop5League(leagueId: number | null | undefined): boolean {
  return isVisibleLeague(leagueId, extraLeaguesEnabled());
}


/**
 * Computes Exchange XI model valuations for every player and publishes all
 * updated prices and daily factor breakdowns ATOMICALLY inside one Postgres
 * transaction so no user can trade ahead of a partial price update.
 */
let valuationChain: Promise<unknown> = Promise.resolve();

export function publishDailyValuations(
  asOfDate = dayKeyInZone(new Date()),
): Promise<{ valued: number }> {
  const run = valuationChain.catch(() => undefined).then(() => publishDailyValuationsNow(asOfDate));
  valuationChain = run;
  return run;
}

async function loadLeagueChangeContext(asOfDate: string): Promise<
  Map<number, {
    priorLeagueStrength: number;
    weight: number;
    parentLeagueId: number | null;
    priorMove: {
      leagueId: number | null;
      standingRank: number | null;
      leagueTeamCount: number | null;
      teamPlayed: number | null;
      teamPoints: number | null;
      leagueStrength: number;
    };
  }>
> {
  const out = new Map<number, {
    priorLeagueStrength: number;
    weight: number;
    parentLeagueId: number | null;
    priorMove: {
      leagueId: number | null;
      standingRank: number | null;
      leagueTeamCount: number | null;
      teamPlayed: number | null;
      teamPoints: number | null;
      leagueStrength: number;
    };
  }>();
  const [teams, players, transfers, overrides, fixtures] = await Promise.all([
    sql<{
      api_team_id: number;
      league_id: number;
      standing_rank: number | null;
      points: number | null;
      played: number | null;
    }>("select api_team_id, league_id, standing_rank, points, played from teams"),
    sql<{ api_player_id: number; name: string; api_team_id: number | null; league_id: number | null }>(
      "select api_player_id, name, api_team_id, league_id from players where merged_into is null and api_player_id is not null",
    ),
    sql<{
      api_player_id: number;
      transfer_date: string;
      from_team_id: number;
      to_team_id: number;
      from_team: string | null;
      to_team: string | null;
      fee_text: string | null;
    }>(
      `select api_player_id, transfer_date::text as transfer_date, from_team_id, to_team_id, from_team, to_team, fee_text
       from player_transfers where transfer_date <= $1::date order by transfer_date`,
      [asOfDate],
    ),
    sql<{
      api_player_id: number;
      stored_date: string;
      from_team: string | null;
      to_team: string | null;
      action: "suppress" | "redate";
      corrected_date: string | null;
    }>(
      `select api_player_id, stored_date::text as stored_date, from_team, to_team, action, corrected_date::text as corrected_date
       from transfer_row_overrides`,
    ).catch(() => []),
    sql<{ match_date: string; home_team_id: number; away_team_id: number }>(
      `select match_date::text as match_date, home_team_id, away_team_id
       from fixtures where status in ('FT', 'AET', 'PEN') and match_date <= $1::date`,
      [asOfDate],
    ),
  ]);
  const leagueByTeam = new Map(teams.map((team) => [team.api_team_id, team.league_id]));
  const teamById = new Map(teams.map((team) => [team.api_team_id, team]));
  const known = new Set(teams.map((team) => team.api_team_id));
  const overridesByPlayer = new Map<number, typeof overrides>();
  for (const row of overrides) {
    const list = overridesByPlayer.get(row.api_player_id) ?? [];
    list.push(row);
    overridesByPlayer.set(row.api_player_id, list);
  }
  const transfersByPlayer = new Map<number, typeof transfers>();
  for (const row of transfers) {
    const list = transfersByPlayer.get(row.api_player_id) ?? [];
    list.push(row);
    transfersByPlayer.set(row.api_player_id, list);
  }
  for (const player of players) {
    const usable = applyTransferOverrides(
      transfersByPlayer.get(player.api_player_id) ?? [],
      overridesByPlayer.get(player.api_player_id) ?? [],
    ).filter(
      (row) =>
        !transferDestinationRejected({
          toTeamId: row.to_team_id,
          toTeam: row.to_team,
          playerName: player.name,
          knownTeamIds: known,
        }),
    );
    const latest = usable.filter((row) => row.to_team_id === player.api_team_id).at(-1);
    if (!latest || player.league_id == null) continue;
    const fromLeague = leagueByTeam.get(latest.from_team_id) ?? null;
    if (fromLeague == null || fromLeague === player.league_id) continue;
    const matches = fixtures.filter(
      (fixture) =>
        fixture.match_date >= latest.transfer_date &&
        (fixture.home_team_id === player.api_team_id || fixture.away_team_id === player.api_team_id),
    ).length;
    const fromTeam = teamById.get(latest.from_team_id);
    out.set(player.api_player_id, {
      priorLeagueStrength: leagueStrengthFor(fromLeague),
      weight: leagueChangeWeightFor(matches),
      parentLeagueId: isLoanFee(latest.fee_text) ? fromLeague : null,
      priorMove: {
        leagueId: fromLeague,
        standingRank: fromTeam?.standing_rank ?? null,
        leagueTeamCount: null,
        teamPlayed: fromTeam?.played ?? null,
        teamPoints: fromTeam?.points ?? null,
        leagueStrength: leagueStrengthFor(fromLeague),
      },
    });
  }
  return out;
}

async function publishDailyValuationsNow(
  asOfDate: string,
): Promise<{ valued: number }> {
  await seedLegacyPlayersIfNeeded();
  try {
    const {
      captureOriginalClubAudit,
      recordClubCorrections,
      repairPriorityLineups,
    } = await import("./club-lineup-repair");
    await captureOriginalClubAudit();
    const { reconcileClubsFromLatestFixtures } = await import("./club-assignment");
    const clubs = await reconcileClubsFromLatestFixtures();
    await recordClubCorrections(clubs.examples);
    if (clubs.corrected > 0) {
      await sql(
        "insert into game_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value",
        ["club_assignment_from_latest_fixture_v1", JSON.stringify({ corrected: clubs.corrected, examples: clubs.examples.slice(0, 12), at: new Date().toISOString() })],
      ).catch(() => undefined);
    }
    await repairPriorityLineups();
  } catch (error) {
    console.warn("[club] reconciliation failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const repaired = await repairInvalidPlayerAges(asOfDate);
    if (repaired.repaired > 0) {
      console.log(
        `[age] repaired ${repaired.repaired} player ages; queued ${repaired.queuedResets} valuation resets`,
      );
    }
  } catch (error) {
    console.warn("[age] repair failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const seasonRows = await sql<{ league_id: number; season: number }>(
      "select league_id, season from league_season_state",
    );
    for (const row of seasonRows) leagueSeasonCache.set(row.league_id, row.season);
  } catch {
    // Table exists after migration 015.
  }
  try {
    await loadPriorSeasonStatsIfNeeded();
  } catch (error) {
    console.warn("[universe] prior season stats load failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    await syncOutsideLegacyPlayers();
  } catch (error) {
    console.warn("[universe] outside legacy sync failed:", error instanceof Error ? error.message : String(error));
  }

  type HistoryFactors = { reset?: PriceReset } | null;
  const todayRows = await sql<{ player_id: string; price: string | number; factors: unknown; origin: string }>(
    "select player_id, price, factors, origin from price_history where price_date = $1::date",
    [asOfDate],
  );
  const todayByPid = new Map(todayRows.map((r) => {
    let factors = r.factors;
    if (typeof factors === "string") {
      try { factors = JSON.parse(factors); } catch { factors = null; }
    }
    return [r.player_id, { ...r, factors }];
  }));

  const [playerRows, teamRows, historicalStandingRows, startedClubRows, recentRows, priorPriceRows, sparkRows, newsFeed] =
    await Promise.all([
      sql<{
        id: string;
        api_player_id: number | null;
        age: number | null;
        birth_date: string | Date | null;
        position_group: PositionGroup;
        api_team_id: number | null;
        league_id: number | null;
        active: boolean;
        price_valued: boolean;
        current_price: string | number;
        season_minutes: number;
        season_rating: string | number | null;
        season_goals: number;
        season_assists: number;
        rebase_pending: boolean;
        valued_model_version: string | null;
        rollout_from_price: string | number | null;
        rollout_started_on: string | Date | null;
        merged_into: string | null;
        squad_updated_at: string | Date | null;
        injured: boolean;
        injury_date: string | Date | null;
      }>(
        `select id, api_player_id, age, birth_date, position_group, api_team_id, league_id,
                active, price_valued, current_price, season_minutes, season_rating,
                season_goals, season_assists, rebase_pending, valued_model_version,
                rollout_from_price, rollout_started_on, merged_into, squad_updated_at,
                injured, injury_date
         from players
         where merged_into is null`,
      ),
      sql<{
        api_team_id: number;
        league_id: number;
        standing_rank: number | null;
        points: number | null;
        played: number | null;
      }>(
        "select api_team_id, league_id, standing_rank, points, played from teams",
      ),
      sql<{
        league_id: number;
        season: number;
        team_id: number;
        standing_rank: number | null;
        points: number | null;
        played: number | null;
        team_count: number | null;
      }>(
        "select league_id, season, team_id, standing_rank, points, played, team_count from historical_standings where season >= $1",
        [Math.min(...SYNC_LEAGUES.map((league) => heuristicSeasonYear(league))) - 2],
      ).catch(() => []),
      sql<{ league_id: number; season: number; team_id: number }>(
        `select league_id, season, home_team_id as team_id from fixtures
         where status in ('FT','AET','PEN') and season >= $1
         union
         select league_id, season, away_team_id as team_id from fixtures
         where status in ('FT','AET','PEN') and season >= $1`,
        [Math.min(...SYNC_LEAGUES.map((league) => heuristicSeasonYear(league))) - 1],
      ).catch(() => []),
      sql<{
        api_player_id: number;
        games_cnt: number;
        avg_rating: string | number | null;
        total_minutes: number;
        goals: number;
        assists: number;
        yellows: number;
        reds: number;
      }>(`
        with recent as (
          select
            api_player_id, rating, minutes, goals, assists, yellow_cards, red_cards,
            row_number() over (partition by api_player_id order by match_date desc, api_fixture_id desc) as rn
          from player_match_stats
          where played = true
        )
        select
          api_player_id,
          count(*)::int as games_cnt,
          round(avg(rating)::numeric, 2) as avg_rating,
          coalesce(sum(minutes), 0)::int as total_minutes,
          coalesce(sum(goals), 0)::int as goals,
          coalesce(sum(assists), 0)::int as assists,
          coalesce(sum(yellow_cards), 0)::int as yellows,
          coalesce(sum(red_cards), 0)::int as reds
        from recent
        where rn <= 5
        group by api_player_id
      `),
      sql<{
        player_id: string;
        prev_price: string | number | null;
        week_price: string | number | null;
      }>(
        `with prior as (
           select
             player_id, price, price_date,
             row_number() over (partition by player_id order by price_date desc) as rn
           from price_history
           where price_date < $1::date
         )
         select
           player_id,
           max(case when rn = 1 then price end) as prev_price,
           max(case when rn = 7 then price end) as week_price
         from prior
         where rn <= 7
         group by player_id`,
        [asOfDate],
      ),
      sql<{
        player_id: string;
        spark: number[] | string;
      }>(
        `with prior as (
           select
             player_id, price, price_date,
             row_number() over (partition by player_id order by price_date desc) as rn
           from price_history
           where price_date < $1::date
         )
         select
           player_id,
           jsonb_agg(price::float8 order by price_date asc) as spark
         from prior
         where rn <= 13
         group by player_id`,
        [asOfDate],
      ),
      getNewsFeed(),
    ]);

  const teamById = new Map(teamRows.map((t) => [t.api_team_id, t]));
  const teamCountByLeague = new Map<number, number>();
  for (const t of teamRows) {
    teamCountByLeague.set(t.league_id, (teamCountByLeague.get(t.league_id) ?? 0) + 1);
  }
  const historicalStandingByKey = new Map(
    historicalStandingRows.map((row) => [
      `${row.league_id}:${row.season}:${row.team_id}`,
      row,
    ]),
  );
  const startedClubKeys = new Set(
    startedClubRows.map((row) => `${row.league_id}:${row.season}:${row.team_id}`),
  );
  const startedLeagueSeasons = new Set(
    startedClubRows.map((row) => `${row.league_id}:${row.season}`),
  );
  const recentByApiId = new Map(recentRows.map((r) => [r.api_player_id, r]));
  const priorByPid = new Map(priorPriceRows.map((r) => [r.player_id, r]));
  const sparkByPid = new Map<string, number[]>();
  for (const row of sparkRows) {
    let arr: unknown = row.spark;
    if (typeof arr === "string") {
      try { arr = JSON.parse(arr); } catch { arr = []; }
    }
    if (Array.isArray(arr)) {
      sparkByPid.set(row.player_id, arr.map(Number).filter(Number.isFinite));
    }
  }

  // Index sourced news items by playerId (only items already strictly matched by news.ts)
  const newsByPid = new Map<string, SourcedNewsInput[]>();
  for (const item of newsFeed.items) {
    if (!item.source || !item.url || !item.publishedAt || item.impactPct === 0) continue;
    for (const pid of item.playerIds) {
      const list = newsByPid.get(pid) ?? [];
      list.push({
        headline: item.headline,
        source: item.source,
        url: item.url,
        publishedAt: item.publishedAt,
        impactPct: item.impactPct,
      });
      newsByPid.set(pid, list);
    }
  }

  type ComputedRow = {
    id: string;
    modelValue: number;
    targetPrice: number;
    dailyPrice: number;
    prevPrice: number;
    changePct: number;
    weekChangePct: number;
    factorsJson: string;
    sparkJson: string;
    origin: "daily" | "reset";
    rolloutFrom: number | null;
    rolloutStarted: string | null;
  };

  const priorSeasonRows = await sql<{
    api_player_id: number;
    season: number;
    minutes: number;
    rating: string | number | null;
    goals: number;
    assists: number;
    team_played: number | null;
  }>(
    "select api_player_id, season, minutes, rating, goals, assists, team_played from player_season_stats where season >= $1",
    [Math.min(...SYNC_LEAGUES.map((league) => heuristicSeasonYear(league))) - 5],
  ).catch(() => []);
  const priorSeasons = new Map<number, Map<number, SeasonStatSlice>>();
  for (const row of priorSeasonRows) {
    const bySeason = priorSeasons.get(row.api_player_id) ?? new Map<number, SeasonStatSlice>();
    bySeason.set(row.season, {
      season: row.season,
      minutes: row.minutes,
      rating: row.rating == null ? null : asNumber(row.rating),
      goals: row.goals,
      assists: row.assists,
      teamPlayed: row.team_played,
    });
    priorSeasons.set(row.api_player_id, bySeason);
  }

  try {
    await loadCalibratedLeagueStrengths();
  } catch (error) {
    console.warn("[valuation] calibrated league strengths unavailable:", error instanceof Error ? error.message : String(error));
  }

  const extraEnabled = extraLeaguesEnabled();
  const computed: ComputedRow[] = [];
  let dampingContext: Awaited<ReturnType<typeof loadDampingContext>> | null = null;
  try {
    await refreshUnusedSeasonInjuryHistory();
  } catch (error) {
    console.warn("[damping] injury history refresh failed:", error instanceof Error ? error.message : String(error));
  }
  let availabilityContext: AvailabilityContext | null = null;
  try {
    availabilityContext = await loadAvailabilityContext(europeanSeasonYear(), asOfDate);
  } catch (error) {
    console.warn("[availability] inputs unavailable:", error instanceof Error ? error.message : String(error));
  }
  try {
    dampingContext = await loadDampingContext(europeanSeasonYear(), asOfDate);
  } catch (error) {
    console.warn("[damping] inputs unavailable:", error instanceof Error ? error.message : String(error));
  }
  const leagueChangeByPlayer = await loadLeagueChangeContext(asOfDate).catch(() => new Map());
  for (const p of playerRows) {
    // Do not consume the one-time reset before real data for an outside-league
    // legacy player has been fetched.
    if (OUTSIDE_LEGACY_LEAGUES[p.id] != null && p.squad_updated_at == null && p.rebase_pending) {
      continue;
    }
    // Extra-league players stay unpriced until EXTRA_LEAGUES_ENABLED is turned on.
    if (!isVisibleLeague(p.league_id, extraEnabled)) {
      continue;
    }
    const team = p.api_team_id != null ? teamById.get(p.api_team_id) : undefined;
    const recent = p.api_player_id != null ? recentByApiId.get(p.api_player_id) : undefined;
    const prior = priorByPid.get(p.id);
    const leagueForSeason = p.league_id != null ? SYNC_LEAGUE_BY_ID.get(p.league_id) : undefined;
    const currentSeason = leagueForSeason
      ? (leagueSeasonCache.get(leagueForSeason.id) ?? heuristicSeasonYear(leagueForSeason))
      : europeanSeasonYear();
    const currentSeasonStarted =
      p.league_id != null &&
      p.api_team_id != null &&
      startedClubKeys.has(`${p.league_id}:${currentSeason}:${p.api_team_id}`);
    const leagueSeasonStarted =
      p.league_id != null && startedLeagueSeasons.has(`${p.league_id}:${currentSeason}`);
    // Idle before this club's first finished match of the labelled season.
    // A 0-minute row with last season's table still stored is treated as idle
    // so a July season-label flip cannot wipe value.
    const clubIdle =
      !currentSeasonStarted &&
      (leagueSeasonStarted || (team?.played ?? 0) <= 0 || Number(p.season_minutes) <= 0);
    const priorStanding =
      clubIdle && p.league_id != null && p.api_team_id != null
        ? historicalStandingByKey.get(`${p.league_id}:${currentSeason - 1}:${p.api_team_id}`)
        : undefined;
    const standingRank = clubIdle
      ? (priorStanding?.standing_rank ?? team?.standing_rank ?? null)
      : (team?.standing_rank ?? null);
    const standingPlayed = clubIdle
      ? (priorStanding?.played ?? team?.played ?? null)
      : (team?.played ?? null);
    const standingPoints = clubIdle
      ? (priorStanding?.points ?? team?.points ?? null)
      : (team?.points ?? null);
    const standingTeamCount = clubIdle
      ? (priorStanding?.team_count ?? (p.league_id != null ? (teamCountByLeague.get(p.league_id) ?? 20) : 20))
      : (p.league_id != null ? (teamCountByLeague.get(p.league_id) ?? 20) : 20);
    const prior1 = p.api_player_id == null ? null : (priorSeasons.get(p.api_player_id)?.get(currentSeason - 1) ?? null);
    const prior2 = p.api_player_id == null ? null : (priorSeasons.get(p.api_player_id)?.get(currentSeason - 2) ?? null);
    const prior3 = p.api_player_id == null ? null : (priorSeasons.get(p.api_player_id)?.get(currentSeason - 3) ?? null);
    const usePriorSeasonPerformance = clubIdle && prior1 != null && prior1.minutes > 0;
    const seasonMinutes = usePriorSeasonPerformance ? prior1!.minutes : p.season_minutes;
    const seasonRating = usePriorSeasonPerformance
      ? prior1!.rating
      : (p.season_rating == null ? null : asNumber(p.season_rating));
    const seasonGoals = usePriorSeasonPerformance ? prior1!.goals : p.season_goals;
    const seasonAssists = usePriorSeasonPerformance ? prior1!.assists : p.season_assists;

    const recentForm: RecentFormInput = recent
      ? {
          gamesPlayed: recent.games_cnt,
          avgRating: recent.avg_rating == null ? null : asNumber(recent.avg_rating),
          totalMinutes: recent.total_minutes,
          goals: recent.goals,
          assists: recent.assists,
          yellowCards: recent.yellows,
          redCards: recent.reds,
        }
      : {
          gamesPlayed: 0,
          avgRating: null,
          totalMinutes: 0,
          goals: 0,
          assists: 0,
          yellowCards: 0,
          redCards: 0,
        };

    // All already-valued players use the same daily rule. A pending one-time
    // reset opens directly at the model target.
    const today = todayByPid.get(p.id);
    const previousReset =
      today?.factors && typeof today.factors === "object" && !Array.isArray(today.factors)
        ? (today.factors as HistoryFactors)?.reset
        : undefined;
    const prevPrice =
      p.rebase_pending
        ? null
        : previousReset
          ? previousReset.resetPrice
          : prior?.prev_price != null
            ? asNumber(prior.prev_price)
            : p.price_valued
              ? asNumber(p.current_price)
              : null;

    const legacyDailyMove = usesLegacyDailyMove(asOfDate, today?.factors, today != null);
    const modelInput = {
        age: resolvePlayerAge({
          birthDate:
            p.birth_date instanceof Date
              ? p.birth_date.toISOString().slice(0, 10)
              : p.birth_date
                ? String(p.birth_date).slice(0, 10)
                : null,
          storedAge: p.age,
          asOfDate,
        }),
        positionGroup: p.position_group,
        leagueId: p.league_id,
        priorLeagueStrength: leagueChangeByPlayer.get(p.api_player_id ?? -1)?.priorLeagueStrength ?? null,
        leagueChangeWeight: leagueChangeByPlayer.get(p.api_player_id ?? -1)?.weight ?? 1,
        parentLeagueId: leagueChangeByPlayer.get(p.api_player_id ?? -1)?.parentLeagueId ?? null,
        priorMove: leagueChangeByPlayer.get(p.api_player_id ?? -1)?.priorMove ?? null,
        standingRank,
        leagueTeamCount: standingTeamCount,
        teamPlayed: standingPlayed,
        teamPoints: standingPoints,
        seasonMinutes,
        seasonRating,
        seasonGoals,
        seasonAssists,
        recentAvgRating: recentForm.avgRating,
        recentGamesCount: recentForm.gamesPlayed,
        recentMinutes: recentForm.totalMinutes,
        olderPlayerBlend: true,
        baseline: p.api_player_id == null
          ? null
          : usePriorSeasonPerformance
            ? buildSeasonBaseline([prior1, prior2, prior3])
            : buildSeasonBaseline([
                {
                  season: currentSeason,
                  minutes: p.season_minutes,
                  rating: p.season_rating == null ? null : asNumber(p.season_rating),
                  goals: p.season_goals,
                  assists: p.season_assists,
                  teamPlayed: team?.played ?? null,
                },
                prior1,
                prior2,
              ]),
    };
    let dampedModelValue: number | null = null;
    let unusedDampingDetail: {
      undampedModelValue: number;
      floor: number;
      k: number;
      missed: number;
      injuryMissed: number;
      nonInjuryMissed: number;
    } | undefined;
    let unusedSeasonRecord: {
      applied: boolean;
      undampedModelValue: number;
      floor: number | null;
      k: number;
      missed: number;
      injuryMissed: number;
      nonInjuryMissed: number;
      injured: boolean;
      substantialFloor: boolean;
    } | undefined;
    if (dampingContext && Number(p.season_minutes) === 0) {
      const undampedValue = computeExchangeXIValue(modelInput).modelValue;
      const damping = unusedDampingFor(
        dampingContext,
        {
          id: p.id,
          apiPlayerId: p.api_player_id,
          teamId: p.api_team_id,
          leagueId: p.league_id,
          seasonMinutes: p.season_minutes,
          injured: Boolean(p.injured),
          injuryDate: p.injury_date,
        },
        undampedValue,
      );
      unusedSeasonRecord = {
        applied: damping.applied,
        undampedModelValue: undampedValue,
        floor: damping.floor,
        k: damping.k,
        missed: damping.missed,
        injuryMissed: damping.injuryMissed,
        nonInjuryMissed: damping.nonInjuryMissed,
        injured: Boolean(p.injured),
        substantialFloor: Boolean(damping.substantialFloor),
      };
      if (damping.applied && damping.floor != null) {
        dampedModelValue = damping.modelValue;
        unusedDampingDetail = {
          undampedModelValue: undampedValue,
          floor: damping.floor,
          k: damping.k,
          missed: damping.missed,
          injuryMissed: damping.injuryMissed,
          nonInjuryMissed: damping.nonInjuryMissed,
        };
      }
    }

    let allowModelValueIncrease = false;
    let availabilityRecord: Record<string, unknown> | undefined;
    if (availabilityContext) {
      const status: AvailabilityStatus = availabilityFor(
        availabilityContext,
        { apiPlayerId: p.api_player_id, teamId: p.api_team_id },
        asOfDate,
      );
      const baseValue = dampedModelValue ?? computeExchangeXIValue(modelInput).modelValue;
      let performanceValue = baseValue;
      let anchoredValue: number | null = null;
      let decay = 1;
      if (status.unavailable && Number(p.season_minutes) === 0) {
        const league = p.league_id != null ? SYNC_LEAGUE_BY_ID.get(p.league_id) : undefined;
        const currentSeason = league
          ? (leagueSeasonCache.get(league.id) ?? heuristicSeasonYear(league))
          : europeanSeasonYear();
        const priorBaseline = p.api_player_id == null ? null : buildBaselineForAvailability([
          null,
          priorSeasons.get(p.api_player_id)?.get(currentSeason - 1) ?? null,
          priorSeasons.get(p.api_player_id)?.get(currentSeason - 2) ?? null,
        ]);
        if (priorBaseline) {
          anchoredValue = computeExchangeXIValue({ ...modelInput, baseline: priorBaseline }).modelValue;
          decay = absenceDecay(status.since, asOfDate);
          performanceValue = Math.round(anchoredValue * decay * 100) / 100;
        } else {
          // No previous-season evidence: keep the undamped value rather than the bench damping.
          performanceValue = computeExchangeXIValue(modelInput).modelValue;
        }
        dampedModelValue = performanceValue;
        allowModelValueIncrease = true;
      }
      const age = modelInput.age;
      const fee: FeeAnchor | null = feeAnchorFor(availabilityContext, p.api_player_id, asOfDate, age);
      const blended = blendFee(performanceValue, fee);
      if (fee && Math.abs(blended - performanceValue) > 0.0001) {
        dampedModelValue = blended;
        allowModelValueIncrease = true;
      } else if (status.unavailable && Number(p.season_minutes) === 0) {
        dampedModelValue = performanceValue;
      }
      // Unused players are never valued above the decayed recent fee, unless a floor is higher.
      let feeCapApplied = false;
      if (fee && Number(p.season_minutes) === 0) {
        const beforeCap = dampedModelValue ?? performanceValue;
        if (beforeCap > fee.adjustedFee) {
          const floorGuard = unusedSeasonRecord?.floor ?? 0;
          const capped = Math.max(fee.adjustedFee, Math.min(beforeCap, floorGuard));
          if (capped < beforeCap) {
            dampedModelValue = Math.round(capped * 100) / 100;
            allowModelValueIncrease = true;
            feeCapApplied = true;
          }
        }
      }
      availabilityRecord = {
        feeCapApplied,
        unavailable: status.unavailable,
        via: status.via,
        reason: status.reason,
        since: status.since,
        absentStreak: status.absentStreak,
        anchoredValue,
        decay: Math.round(decay * 1000) / 1000,
        performanceValue,
        fee: fee
          ? {
              fee: fee.fee,
              date: fee.date,
              adjustedFee: fee.adjustedFee,
              weight: fee.weight,
              reported: fee.reported,
              ...(fee.rightsPct != null ? { reportedFee: fee.reportedFee, rightsPct: fee.rightsPct } : {}),
              sourceName: fee.sourceName,
              sourceUrl: fee.sourceUrl,
              sourceDate: fee.sourceDate,
              fromTeam: fee.fromTeam,
              toTeam: fee.toTeam,
            }
          : null,
        finalValue: dampedModelValue ?? performanceValue,
      };
    }

    const evalRes = evaluatePlayerDaily({
      modelInput,
      dampedModelValue,
      unusedDampingDetail,
      allowModelValueIncrease,
      recentForm,
      newsItems: newsByPid.get(p.id) ?? [],
      prevPrice,
      asOfDate,
      legacyDailyMove,
    });

    const prelaunchReset = (process.env.PRELAUNCH_RESET_ON_MODEL_CHANGE ?? "true").toLowerCase() !== "false";
    const versionChanged =
      p.price_valued && p.valued_model_version !== MODEL_META.version;
    const alreadyResetToThisVersion =
      previousReset?.note?.includes(`Exchange XI ${MODEL_META.version} model target`) ?? false;

    let origin: "daily" | "reset" = "daily";
    let rolloutFrom = p.rollout_from_price == null ? null : asNumber(p.rollout_from_price);
    let rolloutStarted =
      p.rollout_started_on instanceof Date
        ? p.rollout_started_on.toISOString().slice(0, 10)
        : p.rollout_started_on
          ? String(p.rollout_started_on).slice(0, 10)
          : null;

    if (versionChanged && prelaunchReset && !alreadyResetToThisVersion) {
      const before = asNumber(p.current_price);
      evalRes.dailyPrice = evalRes.targetPrice;
      evalRes.rawNextPrice = evalRes.targetPrice;
      evalRes.capped = false;
      const reset: PriceReset = {
        date: asOfDate,
        previousPrice: before,
        resetPrice: evalRes.targetPrice,
        note: `One-time reset to Exchange XI ${MODEL_META.version} model target: ${before.toFixed(2)} → ${evalRes.targetPrice.toFixed(2)} coins.`,
        ...(today ? { supersededToday: { price: asNumber(today.price), origin: today.origin, factors: today.factors } } : {}),
      };
      evalRes.reset = reset;
      evalRes.prevPrice = Math.round(before * 100) / 100;
      evalRes.changePct = before > 0
        ? Math.round(((evalRes.dailyPrice - before) / before) * 10000) / 100
        : 0;
      origin = "reset";
      rolloutFrom = null;
      rolloutStarted = null;
    } else if (versionChanged && !prelaunchReset) {
      rolloutFrom = asNumber(p.current_price);
      rolloutStarted = asOfDate;
    }

    if (!(versionChanged && prelaunchReset && !alreadyResetToThisVersion) && !prelaunchReset && rolloutFrom != null && rolloutStarted) {
      const days = Math.max(0, Math.round((Date.parse(asOfDate) - Date.parse(rolloutStarted)) / 86_400_000));
      const progress = Math.min(1, days / MODEL_ROLLOUT_DAYS);
      const phasedTarget = Math.round((rolloutFrom + (evalRes.targetPrice - rolloutFrom) * progress) * 100) / 100;
      const fromPrice = prevPrice ?? asNumber(p.current_price);
      const stepped = stepDailyPrice(fromPrice, phasedTarget, { legacy: legacyDailyMove });
      evalRes.dailyPrice = stepped.dailyPrice;
      evalRes.rawNextPrice = stepped.rawNextPrice;
      evalRes.capped = stepped.capped;
      evalRes.prevPrice = Math.round(fromPrice * 100) / 100;
      evalRes.changePct = stepped.changePct;
      if (progress >= 1) {
        rolloutFrom = null;
        rolloutStarted = null;
      }
    }

    if (p.rebase_pending && p.price_valued && origin !== "reset") {
      const before = asNumber(p.current_price);
      const reset: PriceReset = {
        date: asOfDate,
        previousPrice: before,
        resetPrice: evalRes.targetPrice,
        note: `One-time reset to Exchange XI ${MODEL_META.version} model target: ${before.toFixed(2)} → ${evalRes.targetPrice.toFixed(2)} coins.`,
        ...(today ? { supersededToday: { price: asNumber(today.price), origin: today.origin, factors: today.factors } } : {}),
      };
      evalRes.reset = reset;
      if (p.price_valued && before > 0) {
        evalRes.prevPrice = Math.round(before * 100) / 100;
        evalRes.changePct = Math.round(((evalRes.dailyPrice - before) / before) * 10000) / 100;
      }
      origin = "reset";
    } else if (previousReset && origin !== "reset") {
      evalRes.reset = previousReset;
      origin = "reset";
      if (previousReset.previousPrice > 0) {
        evalRes.prevPrice = previousReset.previousPrice;
        evalRes.changePct =
          Math.round(((evalRes.dailyPrice - previousReset.previousPrice) / previousReset.previousPrice) * 10000) / 100;
      }
    }

    if (origin === "reset") {
      // A model reset rebaselines the quote. It is not a market move.
      evalRes.changePct = 0;
      evalRes.prevPrice = evalRes.dailyPrice;
    }

    const publishedRealignment =
      today?.factors && typeof today.factors === "object" && !Array.isArray(today.factors)
        ? (today.factors as { realignment?: unknown }).realignment
        : undefined;
    if (publishedRealignment && today && origin !== "reset") {
      // A one-time realignment set this day's price to the model target.
      // A same-day rerun must keep it, and it is not a market move.
      const kept = Math.round(asNumber(today.price) * 100) / 100;
      evalRes.dailyPrice = kept;
      evalRes.rawNextPrice = kept;
      evalRes.prevPrice = kept;
      evalRes.changePct = 0;
      evalRes.capped = false;
      (evalRes as DailyValuationResult & { realignment?: unknown }).realignment = publishedRealignment;
      const keptFactors = today.factors as Record<string, unknown>;
      const nextFactors = evalRes as unknown as Record<string, unknown>;
      for (const key of ["realignmentCorrected", "realignmentDamped", "realignmentCorrectedData", "realignmentInjuryFee", "realignmentInjuryTightened", "realignmentFeeWeight", "realignmentCuratedFees", "realignmentCuratedFees2", "realignmentCuratedFees3", "realignmentPartialRights", "realignmentYoungFee"]) {
        if (keptFactors[key] != null) nextFactors[key] = keptFactors[key];
      }
    }

    const weekBase = prior?.week_price != null ? asNumber(prior.week_price) : null;
    const weekChangePct =
      origin === "reset"
        ? 0
        : weekBase != null && weekBase > 0
          ? Math.round(((evalRes.dailyPrice - weekBase) / weekBase) * 10000) / 100
          : evalRes.changePct;

    const priorSpark = sparkByPid.get(p.id) ?? [];
    const spark = origin === "reset"
      ? [evalRes.dailyPrice, evalRes.dailyPrice]
      : [...priorSpark.slice(-13), evalRes.dailyPrice];
    if (spark.length === 1) spark.unshift(evalRes.dailyPrice);

    computed.push({
      id: p.id,
      modelValue: evalRes.modelValue,
      targetPrice: evalRes.targetPrice,
      dailyPrice: evalRes.dailyPrice,
      prevPrice: evalRes.prevPrice,
      changePct: evalRes.changePct,
      weekChangePct,
      factorsJson: JSON.stringify({
        ...evalRes,
        ...(unusedSeasonRecord ? { unusedSeason: unusedSeasonRecord } : {}),
        ...(availabilityRecord ? { availabilityModel: availabilityRecord } : {}),
      }),
      sparkJson: JSON.stringify(spark),
      origin,
      rolloutFrom,
      rolloutStarted,
    });
  }

  // Publish ALL players' prices and today's price_history ATOMICALLY in one transaction
  const CHUNK = 150;
  await withTransaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(7272745)");
    for (let i = 0; i < computed.length; i += CHUNK) {
      const batch = computed.slice(i, i + CHUNK);

      // 1) Upsert today's price_history (never mutates past days)
      const phValues: string[] = [];
      const phArgs: unknown[] = [];
      let pIdx = 1;
      for (const row of batch) {
        phValues.push(
          `($${pIdx++}, $${pIdx++}::date, $${pIdx++}, $${pIdx++}, $${pIdx++}::jsonb, $${pIdx++})`,
        );
        phArgs.push(row.id, asOfDate, row.dailyPrice, row.changePct, row.factorsJson, row.origin);
      }
      await tx.query(
        `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
         values ${phValues.join(", ")}
         on conflict (player_id, price_date) do update set
           price = excluded.price,
           change_pct = excluded.change_pct,
           factors = excluded.factors,
           origin = excluded.origin,
           recorded_at = now()`,
        phArgs,
      );

      // 2) Update players current quote & model breakdown
      const upValues: string[] = [];
      const upArgs: unknown[] = [];
      let uIdx = 1;
      for (const row of batch) {
        upValues.push(
          `($${uIdx++}, $${uIdx++}::numeric, $${uIdx++}::numeric, $${uIdx++}::numeric, $${uIdx++}::numeric, $${uIdx++}::numeric, $${uIdx++}::numeric, $${uIdx++}::jsonb, $${uIdx++}::jsonb, $${uIdx++}, $${uIdx++}::numeric, $${uIdx++}::date)`,
        );
        upArgs.push(
          row.id,
          row.modelValue,
          row.targetPrice,
          row.dailyPrice,
          row.prevPrice,
          row.changePct,
          row.weekChangePct,
          row.factorsJson,
          row.sparkJson,
          MODEL_META.version,
          row.rolloutFrom,
          row.rolloutStarted,
        );
      }
      await tx.query(
        `update players p
         set model_value = v.model_value,
             rebase_pending = false,
             target_price = v.target_price,
             current_price = v.daily_price,
             prev_price = v.prev_price,
             change_pct = v.change_pct,
             week_change_pct = v.week_change_pct,
             price_factors = v.factors,
             spark = v.spark,
             price_valued = true,
             valued_model_version = v.valued_model_version,
             rollout_from_price = v.rollout_from_price,
             rollout_started_on = v.rollout_started_on,
             price_updated_at = now()
         from (values ${upValues.join(", ")}) as v(
           id, model_value, target_price, daily_price, prev_price,
           change_pct, week_change_pct, factors, spark,
           valued_model_version, rollout_from_price, rollout_started_on
         )
         where p.id = v.id`,
        upArgs,
      );
    }

    await tx.query(
      "update universe_sync_state set last_valuation_date = $1::date, updated_at = now() where singleton = true",
      [asOfDate],
    );
  });

  try {
    await repairDisplayedQuotesFromHistory();
  } catch (error) {
    console.warn(
      "[valuation] quote rebaseline failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  try {
    await sql(`
      with recent as (
        select
          api_player_id,
          minutes,
          row_number() over (
            partition by api_player_id
            order by match_date desc, api_fixture_id desc
          ) as rn
        from player_match_stats
        where played = true
      ),
      agg as (
        select
          api_player_id,
          coalesce(sum(minutes), 0)::int as recent_minutes,
          (count(*) >= 3 and coalesce(sum(minutes), 0) >= 180) as form_rank_ok
        from recent
        where rn <= 5
        group by api_player_id
      )
      update players p
      set recent_minutes = coalesce(agg.recent_minutes, 0),
          form_rank_ok = coalesce(agg.form_rank_ok, false)
      from agg
      where p.api_player_id = agg.api_player_id
    `);
  } catch (error) {
    console.warn(
      "[valuation] recent-form precompute failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { scheduleStandingsRefresh } = await import("./standings-refresh");
    scheduleStandingsRefresh("valuation");
  } catch (error) {
    console.warn(
      "[valuation] portfolio value refresh failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  invalidateMarketCache();
  try {
    const { refreshIndexHistory } = await import("./exchange-index");
    await refreshIndexHistory();
  } catch (error) {
    console.warn(
      "[valuation] index refresh failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn(
      "[quotes] post-valuation chart refresh failed:",
      error instanceof Error ? error.message : String(error),
    );
  }

  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn(
      "[recs] rebuild failed after valuation:",
      error instanceof Error ? error.message : String(error),
    );
  }

  console.log(`[valuation] atomically published ${computed.length} player valuations for ${asOfDate}`);
  try {
    const { runDailyCallsMaintenance } = await import("./daily-calls");
    await runDailyCallsMaintenance();
  } catch (error) {
    console.warn(
      `[calls] resolve after valuation failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  if (process.env.API_FOOTBALL_KEY?.trim() && process.env.NODE_ENV !== "test") {
    const timer = setTimeout(() => {
      void import("./club-lineup-repair").then((m) => m.startRemainingLineupRepair());
    }, 5000);
    timer.unref?.();
  }
  return { valued: computed.length };
}
