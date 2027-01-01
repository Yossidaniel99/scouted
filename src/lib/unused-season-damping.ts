import { asNumber, sql } from "./db";
import { SYNC_LEAGUE_BY_ID, SYNC_LEAGUES } from "./club-meta";
import { europeanSeasonYear } from "./league-season";

/**
 * Unused-season damping.
 *
 * A player with a recorded 0 minutes this season moves from his model value V
 * toward a floor F:
 *   V' = F + (V - F) * 0.92^k, only when V > F.
 * F is the latest in-app career estimate (at least 0.5). When no career estimate
 * exists, F = max(league floor, 50% of V).
 * k = max(0, non-injury missed team league matches - 6).
 * A missed match counts only when the player was not listed as injured or ill
 * for that fixture, or inside a sidelined injury period. Card suspensions,
 * coach decisions, rest and similar non-injury absences still count as missed.
 * Any minutes this season remove the damping. The target stays V' * form * news,
 * and prices move toward it with the normal daily rule.
 */
export const UNUSED_DAMPING_RATE = 0.08;
export const UNUSED_DAMPING_FREE_MISSES = 6;
/**
 * A zero-minute player who played a substantial recent league season keeps at least
 * half of his pre-damping value. 1,500 league minutes is about 17 full matches,
 * roughly a regular starter's or strong rotation player's season, so a short spell
 * on the bench this season should not erase most of that established value.
 */
export const SUBSTANTIAL_RECENT_SEASON_MINUTES = 1500;
export const SUBSTANTIAL_SEASON_MIN_SHARE = 0.5;

export type UnusedDamping = {
  applied: boolean;
  modelValue: number;
  floor: number | null;
  /** True when the substantial-recent-season rule raised the floor above the career/fallback floor. */
  substantialFloor?: boolean;
  k: number;
  missed: number;
  injuryMissed: number;
  nonInjuryMissed: number;
  absentMissed?: number;
};

const NON_INJURY_REASON =
  /card|suspend|coach|decision|rest\b|inactive|personal|transfer|loan|doping|disciplinary|roster|fitness|negotiat|national|international|ineligible|not in squad|lack of/i;

/** True when an availability reason describes an injury or illness. */
export function isInjuryReason(reason: string | null | undefined): boolean {
  const text = (reason ?? "").trim();
  if (!text) return false;
  if (/^unknown$/i.test(text)) return false;
  return !NON_INJURY_REASON.test(text);
}

export function leagueFloorFor(leagueId: number | null): number {
  if (leagueId == null) return 0.5;
  return SYNC_LEAGUE_BY_ID.get(leagueId)?.floor ?? 0.5;
}

export function unusedSeasonFloor(input: {
  modelValue: number;
  careerEstimate: number | null;
  leagueId: number | null;
  /** Highest domestic-league minutes in either of the previous two seasons. */
  recentSeasonMinutes?: number | null;
}): number {
  const base =
    input.careerEstimate != null && Number.isFinite(input.careerEstimate) && input.careerEstimate > 0
      ? Math.max(0.5, input.careerEstimate)
      : Math.max(leagueFloorFor(input.leagueId), 0.5 * input.modelValue);
  if ((input.recentSeasonMinutes ?? 0) >= SUBSTANTIAL_RECENT_SEASON_MINUTES) {
    return Math.max(base, SUBSTANTIAL_SEASON_MIN_SHARE * input.modelValue);
  }
  return base;
}

export function substantialSeasonFloorApplied(input: {
  modelValue: number;
  careerEstimate: number | null;
  leagueId: number | null;
  recentSeasonMinutes?: number | null;
}): boolean {
  if ((input.recentSeasonMinutes ?? 0) < SUBSTANTIAL_RECENT_SEASON_MINUTES) return false;
  const base = unusedSeasonFloor({ ...input, recentSeasonMinutes: 0 });
  return SUBSTANTIAL_SEASON_MIN_SHARE * input.modelValue > base;
}

export function dampUnusedValue(modelValue: number, floor: number, k: number): number {
  if (!(modelValue > floor) || k <= 0) return modelValue;
  const damped = floor + (modelValue - floor) * Math.pow(1 - UNUSED_DAMPING_RATE, k);
  return Math.round(damped * 100) / 100;
}

export type TeamFixture = { fixtureId: number; date: string };
export type InjuryEvent = { fixtureId: number; date: string; reason: string | null };
export type SidelinedPeriod = { start: string; end: string | null; type: string };

function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Count team league matches missed, split into injury and non-injury.
 * teamFixtures must be the finished league fixtures of the player's club this season,
 * on or before asOf.
 */
export function countMissedMatches(input: {
  teamFixtures: TeamFixture[];
  playedFixtureIds: Set<number>;
  injuryEvents: InjuryEvent[];
  sidelined: SidelinedPeriod[];
  currentlyInjured: boolean;
  currentInjuryDate: string | null;
}): { missed: number; injuryMissed: number; nonInjuryMissed: number } {
  const injuredFixtures = new Set<number>();
  const injuredDates = new Set<string>();
  for (const e of input.injuryEvents) {
    if (!isInjuryReason(e.reason)) continue;
    if (e.fixtureId) injuredFixtures.add(e.fixtureId);
    if (e.date) injuredDates.add(e.date);
  }
  const periods = input.sidelined
    .filter((p) => isInjuryReason(p.type))
    .map((p) => ({ start: p.start, end: p.end }));

  // A player currently listed injured gets no additional damping while injured.
  // Matches on or after the listed injury fixture stay out of k, even if older
  // history exists. Earlier non-injury misses still count.
  if (input.currentlyInjured && input.currentInjuryDate) {
    periods.push({ start: input.currentInjuryDate, end: null });
  }

  let missed = 0;
  let injuryMissed = 0;
  for (const fx of input.teamFixtures) {
    if (input.playedFixtureIds.has(fx.fixtureId)) continue;
    missed += 1;
    const byEvent = injuredFixtures.has(fx.fixtureId) || injuredDates.has(fx.date);
    const byPeriod = periods.some((p) => fx.date >= p.start && (p.end == null || fx.date <= addDays(p.end, 0)));
    if (byEvent || byPeriod) injuryMissed += 1;
  }
  return { missed, injuryMissed, nonInjuryMissed: missed - injuryMissed };
}

export function kFromNonInjuryMissed(nonInjuryMissed: number): number {
  return Math.max(0, nonInjuryMissed - UNUSED_DAMPING_FREE_MISSES);
}

type InjuryItem = {
  player?: { id?: number; type?: string; reason?: string };
  fixture?: { id?: number; date?: string };
};

async function fetchJson<T>(path: string): Promise<T | null> {
  const { countedApiFootballFetch } = await import("./api-football-client");
  const { remainingApiFootballBudget } = await import("./api-football-usage");
  if (!process.env.API_FOOTBALL_KEY?.trim()) return null;
  if ((await remainingApiFootballBudget()) <= 2000) return null;
  const response = await countedApiFootballFetch(path, 25_000);
  if (!response || !response.ok) return null;
  const data = (await response.json()) as { response?: T; errors?: unknown };
  const errors = data.errors;
  if (Array.isArray(errors) ? errors.length > 0 : errors && typeof errors === "object" && Object.keys(errors).length > 0) {
    return null;
  }
  return data.response ?? null;
}

const COVERAGE_KEY = "unused_season_injury_history_v1";

/**
 * Store every current-season injury listing per fixture. One request per synced league,
 * at most once every 20 hours. Also refresh sidelined periods for zero-minute players
 * in leagues whose injury feed returned no rows.
 */
export async function refreshUnusedSeasonInjuryHistory(now = new Date()): Promise<void> {
  if (!process.env.API_FOOTBALL_KEY?.trim() || process.env.NODE_ENV === "test") return;
  const season = europeanSeasonYear(now);
  const meta = await sql<{ value: string }>("select value from game_meta where key = $1", [COVERAGE_KEY]);
  let state: { at?: string; leagues?: Record<string, number> } = {};
  if (meta[0]) {
    try { state = JSON.parse(meta[0].value); } catch { state = {}; }
  }
  const fresh = state.at != null && now.getTime() - Date.parse(state.at) < 20 * 60 * 60 * 1000;
  const leagues: Record<string, number> = { ...(state.leagues ?? {}) };

  if (!fresh) {
    for (const league of SYNC_LEAGUES) {
      const rows = await fetchJson<InjuryItem[]>("/injuries?league=" + league.id + "&season=" + season);
      if (!rows) continue;
      leagues[String(league.id)] = rows.length;
      const deduped = new Map<string, {
        api_player_id: number;
        league_id: number;
        injury_date: string;
        fixture_id: number;
        reason: string | null;
        injury_type: string | null;
      }>();
      for (const r of rows) {
        if (!r.player?.id || !r.fixture?.date) continue;
        const item = {
          api_player_id: r.player.id,
          league_id: league.id,
          injury_date: String(r.fixture.date).slice(0, 10),
          fixture_id: r.fixture.id ?? 0,
          reason: r.player.reason ?? null,
          injury_type: r.player.type ?? null,
        };
        deduped.set([item.api_player_id, item.league_id, item.injury_date, item.fixture_id].join("|"), item);
      }
      const payload = [...deduped.values()];
      for (let i = 0; i < payload.length; i += 500) {
        await sql(
          "insert into player_injury_events (api_player_id, league_id, injury_date, fixture_id, reason, injury_type) " +
            "select api_player_id, league_id, injury_date::date, fixture_id, reason, injury_type " +
            "from jsonb_to_recordset($1::jsonb) as x(api_player_id integer, league_id integer, injury_date text, fixture_id integer, reason text, injury_type text) " +
            "on conflict (api_player_id, league_id, injury_date, fixture_id) do update set reason = excluded.reason, injury_type = excluded.injury_type",
          [JSON.stringify(payload.slice(i, i + 500))],
        );
      }
    }
    await sql(
      "insert into game_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()",
      [COVERAGE_KEY, JSON.stringify({ at: now.toISOString(), leagues })],
    );
  }

  const emptyLeagues = Object.entries(leagues).filter(([, n]) => n === 0).map(([id]) => Number(id));
  if (emptyLeagues.length === 0) return;
  const due = await sql<{ api_player_id: number }>(
    "select p.api_player_id from players p left join player_sidelined_fetches f on f.api_player_id = p.api_player_id " +
      "where p.merged_into is null and p.api_player_id is not null and p.season_minutes = 0 " +
      "and p.league_id = any($1::int[]) and (f.fetched_at is null or f.fetched_at < now() - interval '3 days') " +
      "order by p.active desc, p.id limit 400",
    [emptyLeagues],
  );
  for (const row of due) {
    const periods = await fetchJson<Array<{ type?: string; start?: string; end?: string | null }>>(
      "/sidelined?player=" + row.api_player_id,
    );
    if (!periods) break;
    for (const p of periods) {
      if (!p.start || !/^\d{4}-\d{2}-\d{2}/.test(p.start)) continue;
      const end = p.end && /^\d{4}-\d{2}-\d{2}/.test(p.end) ? p.end.slice(0, 10) : null;
      await sql(
        "insert into player_sidelined_periods (api_player_id, start_date, end_date, sidelined_type) values ($1, $2::date, $3::date, $4) " +
          "on conflict (api_player_id, start_date, sidelined_type) do update set end_date = excluded.end_date, fetched_at = now()",
        [row.api_player_id, p.start.slice(0, 10), end, p.type ?? ""],
      );
    }
    await sql(
      "insert into player_sidelined_fetches (api_player_id) values ($1) on conflict (api_player_id) do update set fetched_at = now()",
      [row.api_player_id],
    );
  }
}

export type DampingContext = {
  fixturesByTeam: Map<number, TeamFixture[]>;
  playedByPlayer: Map<number, Set<number>>;
  injuriesByPlayer: Map<number, InjuryEvent[]>;
  sidelinedByPlayer: Map<number, SidelinedPeriod[]>;
  careerByPlayer: Map<string, number>;
  recentMinutesByPlayer: Map<number, number>;
  /** Fixtures where the source listed the player, including unused substitutes. */
  listedByPlayer: Map<number, Set<number>>;
};

function iso(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/** Load the inputs for unused-season damping in a few batched queries. */
export async function loadDampingContext(season: number, asOfDate: string): Promise<DampingContext> {
  const seasonStart = season + "-07-01";
  const leagueIds = SYNC_LEAGUES.map((l) => l.id);
  const zeroPlayers = await sql<{ id: string; api_player_id: number | null }>(
    "select id, api_player_id from players where merged_into is null and season_minutes = 0",
  );
  const apiIds = zeroPlayers.map((p) => p.api_player_id).filter((x): x is number => x != null);
  const playerIds = zeroPlayers.map((p) => p.id);

  const [fixtures, played, injuries, sidelined, career, recent, listed] = await Promise.all([
    sql<{ api_fixture_id: number; match_date: string | Date; home_team_id: number; away_team_id: number }>(
      "select api_fixture_id, match_date, home_team_id, away_team_id from fixtures " +
        "where season = $1 and league_id = any($2::int[]) and status in ('FT','AET','PEN') " +
        "and match_date >= $3::date and match_date <= $4::date",
      [season, leagueIds, seasonStart, asOfDate],
    ),
    apiIds.length
      ? sql<{ api_player_id: number; api_fixture_id: number }>(
          "select api_player_id, api_fixture_id from player_match_stats where played = true and match_date >= $1::date and api_player_id = any($2::int[])",
          [seasonStart, apiIds],
        )
      : Promise.resolve([]),
    apiIds.length
      ? sql<{ api_player_id: number; fixture_id: number; injury_date: string | Date; reason: string | null }>(
          "select api_player_id, fixture_id, injury_date, reason from player_injury_events where injury_date >= $1::date and api_player_id = any($2::int[])",
          [seasonStart, apiIds],
        )
      : Promise.resolve([]),
    apiIds.length
      ? sql<{ api_player_id: number; start_date: string | Date; end_date: string | Date | null; sidelined_type: string }>(
          "select api_player_id, start_date, end_date, sidelined_type from player_sidelined_periods where api_player_id = any($1::int[])",
          [apiIds],
        )
      : Promise.resolve([]),
    playerIds.length
      ? sql<{ player_id: string; model_value: string | number }>(
          "select distinct on (player_id) player_id, model_value from player_career_values where player_id = any($1::text[]) order by player_id, as_of desc",
          [playerIds],
        )
      : Promise.resolve([]),
    apiIds.length
      ? sql<{ api_player_id: number; minutes: number }>(
          "select api_player_id, max(minutes)::int as minutes from player_season_stats " +
            "where season in ($1, $2) and api_player_id = any($3::int[]) group by api_player_id",
          [season - 1, season - 2, apiIds],
        )
      : Promise.resolve([]),
    apiIds.length
      ? sql<{ api_player_id: number; api_fixture_id: number }>(
          "select api_player_id, api_fixture_id from player_match_stats where match_date >= $1::date and api_player_id = any($2::int[]) " +
            "union all select -1 as api_player_id, api_fixture_id from player_match_stats where match_date >= $1::date group by api_fixture_id",
          [seasonStart, apiIds],
        )
      : Promise.resolve([]),
  ]);

  const listedByPlayer = new Map<number, Set<number>>();
  for (const row of listed) {
    const set = listedByPlayer.get(row.api_player_id) ?? new Set<number>();
    set.add(Number(row.api_fixture_id));
    listedByPlayer.set(row.api_player_id, set);
  }

  const fixturesByTeam = new Map<number, TeamFixture[]>();
  for (const f of fixtures) {
    const item = { fixtureId: Number(f.api_fixture_id), date: iso(f.match_date) };
    for (const team of [Number(f.home_team_id), Number(f.away_team_id)]) {
      const list = fixturesByTeam.get(team) ?? [];
      list.push(item);
      fixturesByTeam.set(team, list);
    }
  }
  const playedByPlayer = new Map<number, Set<number>>();
  for (const p of played) {
    const set = playedByPlayer.get(p.api_player_id) ?? new Set<number>();
    set.add(Number(p.api_fixture_id));
    playedByPlayer.set(p.api_player_id, set);
  }
  const injuriesByPlayer = new Map<number, InjuryEvent[]>();
  for (const e of injuries) {
    const list = injuriesByPlayer.get(e.api_player_id) ?? [];
    list.push({ fixtureId: Number(e.fixture_id), date: iso(e.injury_date), reason: e.reason });
    injuriesByPlayer.set(e.api_player_id, list);
  }
  const sidelinedByPlayer = new Map<number, SidelinedPeriod[]>();
  for (const s of sidelined) {
    const list = sidelinedByPlayer.get(s.api_player_id) ?? [];
    list.push({ start: iso(s.start_date), end: s.end_date ? iso(s.end_date) : null, type: s.sidelined_type });
    sidelinedByPlayer.set(s.api_player_id, list);
  }
  const careerByPlayer = new Map<string, number>();
  for (const c of career) careerByPlayer.set(c.player_id, asNumber(c.model_value));
  const recentMinutesByPlayer = new Map<number, number>();
  for (const r of recent) recentMinutesByPlayer.set(r.api_player_id, Number(r.minutes) || 0);
  return { fixturesByTeam, playedByPlayer, injuriesByPlayer, sidelinedByPlayer, careerByPlayer, recentMinutesByPlayer, listedByPlayer };
}

export function unusedDampingFor(
  ctx: DampingContext,
  player: {
    id: string;
    apiPlayerId: number | null;
    teamId: number | null;
    leagueId: number | null;
    seasonMinutes: number;
    injured: boolean;
    injuryDate: string | Date | null;
  },
  modelValue: number,
): UnusedDamping {
  const none: UnusedDamping = { applied: false, modelValue, floor: null, k: 0, missed: 0, injuryMissed: 0, nonInjuryMissed: 0 };
  if (player.seasonMinutes !== 0 || player.teamId == null) return none;
  const teamFixtures = ctx.fixturesByTeam.get(player.teamId) ?? [];
  if (teamFixtures.length === 0) return none;
  const counts = countMissedMatches({
    teamFixtures,
    playedFixtureIds: player.apiPlayerId != null ? (ctx.playedByPlayer.get(player.apiPlayerId) ?? new Set()) : new Set(),
    injuryEvents: player.apiPlayerId != null ? (ctx.injuriesByPlayer.get(player.apiPlayerId) ?? []) : [],
    sidelined: player.apiPlayerId != null ? (ctx.sidelinedByPlayer.get(player.apiPlayerId) ?? []) : [],
    currentlyInjured: player.injured,
    currentInjuryDate: player.injuryDate ? iso(player.injuryDate) : null,
  });
  // Fixtures where the source has no entry for the player (not even an unused
  // substitute) are treated as unavailable, not benched, and do not count toward k.
  let absentMissed = 0;
  if (player.apiPlayerId != null) {
    const listedSet = ctx.listedByPlayer.get(player.apiPlayerId) ?? new Set<number>();
    const playedSet = ctx.playedByPlayer.get(player.apiPlayerId) ?? new Set<number>();
    for (const fx of teamFixtures) {
      if (playedSet.has(fx.fixtureId)) continue;
      const fixtureHasSquadList = (ctx.listedByPlayer.get(-1)?.has(fx.fixtureId) ?? false);
      if (fixtureHasSquadList && !listedSet.has(fx.fixtureId)) absentMissed += 1;
    }
  }
  const benchedNonInjury = Math.max(0, counts.nonInjuryMissed - absentMissed);
  const k = kFromNonInjuryMissed(benchedNonInjury);
  const floorInput = {
    modelValue,
    careerEstimate: ctx.careerByPlayer.get(player.id) ?? null,
    leagueId: player.leagueId,
    recentSeasonMinutes: player.apiPlayerId != null ? (ctx.recentMinutesByPlayer.get(player.apiPlayerId) ?? 0) : 0,
  };
  const floor = unusedSeasonFloor(floorInput);
  const substantialFloor = substantialSeasonFloorApplied(floorInput);
  const damped = dampUnusedValue(modelValue, floor, k);
  return {
    applied: damped < modelValue,
    modelValue: damped,
    floor,
    substantialFloor,
    k,
    ...counts,
    absentMissed,
  };
}

export type DampingAuditRow = {
  id: string;
  name: string;
  club: string | null;
  league: string | null;
  injured: boolean;
  seasonMinutes: number;
  modelValue: number;
  targetPrice: number;
  currentPrice: number;
  unusedSeason: {
    applied: boolean;
    undampedModelValue: number;
    floor: number | null;
    k: number;
    missed: number;
    injuryMissed: number;
    nonInjuryMissed: number;
    injured: boolean;
  } | null;
};

/** Read-only summary of unused-season damping stored on the latest published factors. */
export async function readUnusedSeasonDampingAudit(): Promise<{
  asOf: string | null;
  zeroMinutePlayers: number;
  damped: number;
  injuryExempted: number;
  injuryReduced: number;
  currentlyInjuredZeroMinutes: number;
  rows: DampingAuditRow[];
}> {
  const latest = await sql<{ d: string | Date }>("select max(price_date) as d from price_history");
  const asOf = latest[0]?.d ? iso(latest[0].d) : null;
  if (!asOf) {
    return { asOf: null, zeroMinutePlayers: 0, damped: 0, injuryExempted: 0, injuryReduced: 0, currentlyInjuredZeroMinutes: 0, rows: [] };
  }
  const rows = await sql<{
    id: string;
    name: string;
    club: string | null;
    league: string | null;
    injured: boolean;
    season_minutes: number;
    model_value: string | number;
    target_price: string | number;
    current_price: string | number;
    factors: unknown;
  }>(
    "select p.id, p.name, p.club, p.league, p.injured, p.season_minutes, p.model_value, p.target_price, p.current_price, h.factors " +
      "from players p left join price_history h on h.player_id = p.id and h.price_date = $1::date " +
      "where p.merged_into is null",
    [asOf],
  );
  const out: DampingAuditRow[] = [];
  let damped = 0;
  let injuryExempted = 0;
  let injuryReduced = 0;
  let currentlyInjuredZeroMinutes = 0;
  for (const row of rows) {
    const factors = typeof row.factors === "string" ? JSON.parse(row.factors) : row.factors;
    const unusedSeason = factors && typeof factors === "object"
      ? ((factors as { unusedSeason?: DampingAuditRow["unusedSeason"] }).unusedSeason ?? null)
      : null;
    if (unusedSeason?.applied) damped += 1;
    if (row.injured) currentlyInjuredZeroMinutes += 1;
    if (unusedSeason && unusedSeason.injuryMissed > 0) {
      const withoutExemption = Math.max(0, unusedSeason.missed - UNUSED_DAMPING_FREE_MISSES);
      if (withoutExemption > 0 && unusedSeason.k === 0) injuryExempted += 1;
      else if (withoutExemption > unusedSeason.k) injuryReduced += 1;
    }
    out.push({
      id: row.id,
      name: row.name,
      club: row.club,
      league: row.league,
      injured: Boolean(row.injured),
      seasonMinutes: Number(row.season_minutes),
      modelValue: asNumber(row.model_value),
      targetPrice: asNumber(row.target_price),
      currentPrice: asNumber(row.current_price),
      unusedSeason,
    });
  }
  return {
    asOf,
    zeroMinutePlayers: rows.length,
    damped,
    injuryExempted,
    injuryReduced,
    currentlyInjuredZeroMinutes,
    rows: out,
  };
}
