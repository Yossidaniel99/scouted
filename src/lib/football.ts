import { cacheAgeMs, foldName, readCache, writeCache } from "./cache";
import { PLAYERS, type Player } from "./players";

export type MatchEventFact = {
  playerId: string;
  date: string;
  kind: "goal" | "assist" | "card";
  detail: string;
  source: string;
  sourceUrl: string;
  eventId: string;
};

export type ClubMatch = {
  eventId: string;
  date: string;
  name: string;
  home: string;
  away: string;
  homeScore: string | null;
  awayScore: string | null;
  source: string;
  sourceUrl: string;
};

export type InjuryFact = {
  playerId: string;
  type: string;
  reason: string;
  fixture: string | null;
  date: string | null;
  source: string;
};

export type RatedGame = {
  playerId: string;
  fixtureId: string;
  date: string;
  opponent: string;
  competition: string;
  rating: number | null;
  minutes: number | null;
  goals: number | null;
  assists: number | null;
  source: string;
};

export type FootballFeed = {
  fetchedAt: string | null;
  sportsDbUpdatedAt: string | null;
  apiFootballUpdatedAt: string | null;
  apiFootballKeyPresent: boolean;
  apiFootballStatus: string;
  clubMatches: Record<string, ClubMatch>;
  events: MatchEventFact[];
  injuries: InjuryFact[];
  games: RatedGame[];
  notes: string[];
};

const SPORTS_DB = "https://www.thesportsdb.com/api/v1/json/123";
const API_FOOTBALL = "https://v3.football.api-sports.io";
const SPORTS_TTL_MS = 6 * 60 * 60 * 1000;
const API_TTL_MS = 6 * 60 * 60 * 1000;
const FEED_KEY = "football:feed:v3";

const LEAGUE_IDS = ["4328", "4335", "4332", "4331", "4334", "4337", "4339"];

let inflight: Promise<FootballFeed> | null = null;

export function apiFootballKey(): string {
  return process.env.API_FOOTBALL_KEY?.trim() ?? "";
}

export async function getFootballFeed(): Promise<FootballFeed> {
  const cached = await readCache<FootballFeed>(FEED_KEY);
  const coverage = cached
    ? Object.keys(cached.payload.clubMatches).length / Math.max(PLAYERS.length, 1)
    : 0;
  const sportsTtl = coverage >= 0.9 ? SPORTS_TTL_MS : 10 * 60 * 1000;
  const sportsFresh =
    cached?.payload.sportsDbUpdatedAt &&
    cacheAgeMs(cached.payload.sportsDbUpdatedAt) < sportsTtl;
  const apiFresh =
    !apiFootballKey() ||
    (cached?.payload.apiFootballUpdatedAt &&
      cacheAgeMs(cached.payload.apiFootballUpdatedAt) < API_TTL_MS &&
      cached.payload.apiFootballKeyPresent);
  if (cached && sportsFresh && apiFresh) {
    return { ...cached.payload, fetchedAt: cached.fetchedAt };
  }
  inflight ??= refreshFootball(cached?.payload ?? null).finally(() => {
    inflight = null;
  });
  return inflight;
}

export function gamesForPlayer(feed: FootballFeed, playerId: string): RatedGame[] {
  return feed.games
    .filter((game) => game.playerId === playerId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function injuryForPlayer(
  feed: FootballFeed,
  playerId: string,
): InjuryFact | null {
  return feed.injuries.find((injury) => injury.playerId === playerId) ?? null;
}

export function eventsForPlayer(
  feed: FootballFeed,
  playerId: string,
): MatchEventFact[] {
  return feed.events
    .filter((event) => event.playerId === playerId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

async function refreshFootball(previous: FootballFeed | null): Promise<FootballFeed> {
  const notes: string[] = [];
  let clubMatches = previous?.clubMatches ?? {};
  let events = previous?.events ?? [];
  let sportsDbUpdatedAt = previous?.sportsDbUpdatedAt ?? null;

  try {
    const sports = await refreshSportsDb();
    clubMatches = { ...(previous?.clubMatches ?? {}), ...sports.clubMatches };
    events = sports.events.length > 0 ? sports.events : previous?.events ?? [];
    sportsDbUpdatedAt = new Date().toISOString();
    notes.push(...sports.notes);
  } catch (error) {
    notes.push(
      `TheSportsDB refresh failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }

  const key = apiFootballKey();
  let injuries = previous?.injuries ?? [];
  let games = previous?.games ?? [];
  let apiFootballUpdatedAt = previous?.apiFootballUpdatedAt ?? null;
  let apiFootballStatus = key
    ? previous?.apiFootballStatus ?? "API-Football key present; refresh pending"
    : "Waiting on an API-Football key. Injury status and match ratings stay hidden until the key is set.";

  if (!key) {
    injuries = [];
    games = [];
    apiFootballUpdatedAt = null;
  } else {
    try {
      const api = await refreshApiFootball();
      injuries = api.injuries;
      games = api.games;
      apiFootballStatus = api.status;
      apiFootballUpdatedAt = new Date().toISOString();
      notes.push(...api.notes);
    } catch (error) {
      apiFootballStatus = `API-Football refresh failed: ${
        error instanceof Error ? error.message : "unknown error"
      }`;
      notes.push(apiFootballStatus);
    }
  }

  const payload: FootballFeed = {
    fetchedAt: new Date().toISOString(),
    sportsDbUpdatedAt,
    apiFootballUpdatedAt,
    apiFootballKeyPresent: Boolean(key),
    apiFootballStatus,
    clubMatches,
    events,
    injuries,
    games,
    notes,
  };
  const fetchedAt = await writeCache(FEED_KEY, payload);
  return { ...payload, fetchedAt };
}

async function refreshSportsDb(): Promise<{
  clubMatches: Record<string, ClubMatch>;
  events: MatchEventFact[];
  notes: string[];
}> {
  const notes: string[] = [];
  const byTeam = new Map<string, ClubMatch>();
  const seenEvents = new Map<string, ClubMatch>();
  const teamIds = [...new Set(PLAYERS.map((player) => player.sportsDbTeamId))];

  for (const leagueId of LEAGUE_IDS) {
    try {
      const data = await sportsGet<{ events?: SportsEvent[] | null }>(
        `eventspastleague.php?id=${leagueId}`,
      );
      for (const event of data.events ?? []) {
        rememberTeamMatch(byTeam, seenEvents, event);
      }
    } catch (error) {
      notes.push(
        `TheSportsDB league ${leagueId}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  for (const teamId of teamIds) {
    try {
      const data = await sportsGet<{ results?: SportsEvent[] | null; events?: SportsEvent[] | null }>(
        `eventslast.php?id=${teamId}`,
      );
      const rows = data.results ?? data.events ?? [];
      if (rows.length === 0) {
        notes.push(`TheSportsDB team ${teamId}: no last event returned`);
      }
      for (const event of rows) {
        rememberTeamMatch(byTeam, seenEvents, event);
      }
    } catch (error) {
      notes.push(
        `TheSportsDB team ${teamId}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  const missingTeams = teamIds.filter((teamId) => !byTeam.has(teamId));
  if (missingTeams.length > 0) await sleep(2000);
  for (const teamId of missingTeams) {
    try {
      const data = await sportsGet<{ results?: SportsEvent[] | null; events?: SportsEvent[] | null }>(
        `eventslast.php?id=${teamId}`,
      );
      for (const event of data.results ?? data.events ?? []) {
        rememberTeamMatch(byTeam, seenEvents, event);
      }
    } catch (error) {
      notes.push(
        `TheSportsDB team retry ${teamId}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  const clubMatches: Record<string, ClubMatch> = {};
  for (const player of PLAYERS) {
    const match = byTeam.get(player.sportsDbTeamId);
    if (match) clubMatches[player.id] = match;
  }

  const uniqueEvents = seenEvents;

  const events: MatchEventFact[] = [];
  for (const match of uniqueEvents.values()) {
    try {
      const data = await sportsGet<{ timeline?: SportsTimeline[] | null }>(
        `lookuptimeline.php?id=${match.eventId}`,
      );
      for (const row of data.timeline ?? []) {
        events.push(...factsFromTimeline(row, match));
      }
    } catch (error) {
      notes.push(
        `TheSportsDB timeline ${match.eventId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  return { clubMatches, events, notes };
}

function rememberTeamMatch(
  byTeam: Map<string, ClubMatch>,
  seenEvents: Map<string, ClubMatch>,
  event: SportsEvent,
) {
  const match = toClubMatch(event);
  if (!match) return;
  seenEvents.set(match.eventId, match);
  for (const teamId of [event.idHomeTeam, event.idAwayTeam]) {
    if (!teamId) continue;
    const current = byTeam.get(teamId);
    if (!current || match.date > current.date) byTeam.set(teamId, match);
  }
}

function toClubMatch(event: SportsEvent): ClubMatch | null {
  if (!event.idEvent || !event.dateEvent) return null;
  return {
    eventId: event.idEvent,
    date: event.dateEvent,
    name: event.strEvent ?? `${event.strHomeTeam} vs ${event.strAwayTeam}`,
    home: event.strHomeTeam ?? "",
    away: event.strAwayTeam ?? "",
    homeScore: event.intHomeScore ?? null,
    awayScore: event.intAwayScore ?? null,
    source: "TheSportsDB",
    sourceUrl: `https://www.thesportsdb.com/event/${event.idEvent}`,
  };
}

function factsFromTimeline(row: SportsTimeline, match: ClubMatch): MatchEventFact[] {
  const facts: MatchEventFact[] = [];
  const kind = (row.strTimeline ?? "").toLowerCase();
  if (kind === "goal") {
    const scorer = findPlayer(row.strPlayer);
    if (scorer) {
      facts.push({
        playerId: scorer.id,
        date: match.date,
        kind: "goal",
        detail: `${scorer.name} ${row.strTimelineDetail || "goal"} in ${match.name}`,
        source: "TheSportsDB",
        sourceUrl: match.sourceUrl,
        eventId: match.eventId,
      });
    }
    const assist = findPlayer(row.strAssist);
    if (assist) {
      facts.push({
        playerId: assist.id,
        date: match.date,
        kind: "assist",
        detail: `${assist.name} assist named in ${match.name}`,
        source: "TheSportsDB",
        sourceUrl: match.sourceUrl,
        eventId: match.eventId,
      });
    }
  }
  if (kind === "card") {
    const booked = findPlayer(row.strPlayer);
    if (booked) {
      facts.push({
        playerId: booked.id,
        date: match.date,
        kind: "card",
        detail: `${booked.name} ${row.strTimelineDetail || "card"} in ${match.name}`,
        source: "TheSportsDB",
        sourceUrl: match.sourceUrl,
        eventId: match.eventId,
      });
    }
  }
  return facts;
}

function findPlayer(name: string | null | undefined): Player | null {
  if (!name) return null;
  const folded = foldName(name);
  if (!folded) return null;
  return (
    PLAYERS.find((player) =>
      [player.name, ...player.aliases].some((alias) => foldName(alias) === folded),
    ) ?? null
  );
}

async function refreshApiFootball(): Promise<{
  injuries: InjuryFact[];
  games: RatedGame[];
  status: string;
  notes: string[];
}> {
  const notes: string[] = [];
  const statusProbe = await apiGet<{ response?: unknown[]; errors?: unknown }>(
    "/status",
  );
  if (statusProbe.errors && Object.keys(statusProbe.errors as object).length > 0) {
    return {
      injuries: [],
      games: [],
      status: `API-Football rejected the key or request: ${JSON.stringify(statusProbe.errors)}`,
      notes,
    };
  }

  const season = await detectSeason();
  if (!season) {
    return {
      injuries: [],
      games: [],
      status:
        "API-Football key is set, but the 2026 season is not available on this plan. Injury status and match ratings stay hidden.",
      notes,
    };
  }

  const idMap = await loadApiPlayerIds(season, notes);
  const injuries: InjuryFact[] = [];
  const games: RatedGame[] = [];
  const teamIds = new Map<string, number>();

  for (const player of PLAYERS) {
    const apiId = idMap[player.id];
    if (!apiId) {
      notes.push(`API-Football player id not found for ${player.name}`);
      continue;
    }
    try {
      const injuryData = await apiGet<{ response?: ApiInjury[] }>(
        `/injuries?player=${apiId}&season=${season}`,
      );
      const current = currentInjury(injuryData.response ?? []);
      if (current) {
        injuries.push({
          playerId: player.id,
          type: current.player?.type || current.type || "Unavailable",
          reason: current.player?.reason || current.reason || "Reason not listed",
          fixture: current.fixture?.id ? String(current.fixture.id) : null,
          date: current.fixture?.date?.slice(0, 10) ?? null,
          source: "API-Football",
        });
      }
    } catch (error) {
      notes.push(
        `API-Football injuries ${player.name}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }

    try {
      const sidelined = await apiGet<{ response?: ApiSidelined[] }>(
        `/sidelined?player=${apiId}`,
      );
      const active = (sidelined.response ?? []).find((row) => isActiveSidelined(row));
      if (active && !injuries.some((injury) => injury.playerId === player.id)) {
        injuries.push({
          playerId: player.id,
          type: active.type || "Sidelined",
          reason: active.type || "Sidelined",
          fixture: null,
          date: active.start ?? null,
          source: "API-Football",
        });
      }
    } catch (error) {
      notes.push(
        `API-Football sidelined ${player.name}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }

    const teamId = idMap[`${player.id}:team`];
    if (teamId) teamIds.set(player.sportsDbTeamId, teamId);
  }

  const seenFixtures = new Set<number>();
  for (const teamId of new Set(teamIds.values())) {
    try {
      const fixtures = await apiGet<{ response?: ApiFixture[] }>(
        `/fixtures?team=${teamId}&last=5`,
      );
      for (const fixture of fixtures.response ?? []) {
        const fixtureId = fixture.fixture?.id;
        if (!fixtureId || seenFixtures.has(fixtureId)) continue;
        seenFixtures.add(fixtureId);
        const players = await apiGet<{ response?: ApiFixturePlayers[] }>(
          `/fixtures/players?fixture=${fixtureId}`,
        );
        games.push(...ratedGamesFromFixture(fixture, players.response ?? [], idMap));
      }
    } catch (error) {
      notes.push(
        `API-Football fixtures ${teamId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  return {
    injuries,
    games,
    status: `API-Football live for season ${season}`,
    notes,
  };
}

async function detectSeason(): Promise<number | null> {
  try {
    const data = await apiGet<{ response?: unknown[]; errors?: Record<string, string> }>(
      "/leagues?id=39&season=2026",
    );
    const errors = data.errors ?? {};
    const blocked = Object.values(errors).some((value) =>
      /plan|season|access/i.test(String(value)),
    );
    if (!blocked && (data.response?.length ?? 0) > 0) return 2026;
  } catch {
    return null;
  }
  return null;
}

async function loadApiPlayerIds(
  season: number,
  notes: string[],
): Promise<Record<string, number>> {
  const cached = await readCache<Record<string, number>>("api:player-ids");
  const map = { ...(cached?.payload ?? {}) };
  for (const player of PLAYERS) {
    if (map[player.id] && map[`${player.id}:team`]) continue;
    try {
      const query = encodeURIComponent(player.name.normalize("NFD").replace(/\p{M}/gu, ""));
      const data = await apiGet<{ response?: ApiPlayerSearch[] }>(
        `/players?search=${query}&season=${season}`,
      );
      const hit = pickApiPlayer(player, data.response ?? []);
      if (!hit?.player?.id) {
        notes.push(`API-Football search missed ${player.name}`);
        continue;
      }
      map[player.id] = hit.player.id;
      const teamId = hit.statistics?.[0]?.team?.id;
      if (teamId) map[`${player.id}:team`] = teamId;
    } catch (error) {
      notes.push(
        `API-Football search ${player.name}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }
  await writeCache("api:player-ids", map);
  return map;
}

function pickApiPlayer(player: Player, rows: ApiPlayerSearch[]): ApiPlayerSearch | null {
  const wanted = new Set(
    [player.name, ...player.aliases].map((alias) => foldName(alias)),
  );
  const named = rows.filter((row) => {
    const names = [row.player?.name, row.player?.firstname, row.player?.lastname]
      .filter(Boolean)
      .map((value) => foldName(String(value)));
    return names.some((name) => wanted.has(name) || [...wanted].some((alias) => name.includes(alias)));
  });
  return named[0] ?? null;
}

function currentInjury(rows: ApiInjury[]): ApiInjury | null {
  const cutoff = new Date();
  cutoff.setUTCDate(cutoff.getUTCDate() - 3);
  const cutoffDate = cutoff.toISOString().slice(0, 10);
  const recent = rows.filter((row) => {
    const date = row.fixture?.date?.slice(0, 10);
    return Boolean(date && date >= cutoffDate);
  });
  if (recent.length === 0) return null;
  return [...recent].sort((a, b) =>
    String(b.fixture?.date ?? "").localeCompare(String(a.fixture?.date ?? "")),
  )[0] ?? null;
}

function isActiveSidelined(row: ApiSidelined): boolean {
  if (!row.start) return false;
  if (!row.end || row.end === "Unknown") return true;
  return row.end >= new Date().toISOString().slice(0, 10);
}

function ratedGamesFromFixture(
  fixture: ApiFixture,
  teams: ApiFixturePlayers[],
  idMap: Record<string, number>,
): RatedGame[] {
  const games: RatedGame[] = [];
  const date = fixture.fixture?.date?.slice(0, 10) ?? "";
  const competition = fixture.league?.name ?? "Match";
  const home = fixture.teams?.home?.name ?? "Home";
  const away = fixture.teams?.away?.name ?? "Away";
  for (const team of teams) {
    for (const row of team.players ?? []) {
      const apiId = row.player?.id;
      if (!apiId) continue;
      const playerId = Object.entries(idMap).find(
        ([key, value]) => !key.includes(":") && value === apiId,
      )?.[0];
      if (!playerId) continue;
      const stats = row.statistics?.[0];
      const ratingRaw = stats?.games?.rating;
      const rating = ratingRaw == null || ratingRaw === "" ? null : Number(ratingRaw);
      const teamName = team.team?.name ?? "";
      games.push({
        playerId,
        fixtureId: String(fixture.fixture?.id ?? ""),
        date,
        opponent: teamName === home ? away : home,
        competition,
        rating: Number.isFinite(rating) ? rating : null,
        minutes: stats?.games?.minutes ?? null,
        goals: stats?.goals?.total ?? null,
        assists: stats?.goals?.assists ?? null,
        source: "API-Football",
      });
    }
  }
  return games;
}

let lastSportsCall = 0;

async function sportsGet<T>(path: string): Promise<T> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const wait = 1100 - (Date.now() - lastSportsCall);
    if (wait > 0) await sleep(wait);
    lastSportsCall = Date.now();
    try {
      const response = await fetch(`${SPORTS_DB}/${path}`, {
        headers: { "User-Agent": "Scouted/1.0 (play-money simulation)" },
        cache: "no-store",
      });
      if (response.status === 429) {
        lastError = new Error("HTTP 429");
        await sleep(2500 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("fetch failed");
      await sleep(800 * (attempt + 1));
    }
  }
  throw lastError ?? new Error("TheSportsDB request failed");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function apiGet<T>(path: string): Promise<T> {
  const key = apiFootballKey();
  if (!key) throw new Error("API_FOOTBALL_KEY is not set");
  const response = await fetch(`${API_FOOTBALL}${path}`, {
    headers: { "x-apisports-key": key },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

type SportsEvent = {
  idEvent?: string;
  dateEvent?: string;
  strEvent?: string;
  strHomeTeam?: string;
  strAwayTeam?: string;
  intHomeScore?: string | null;
  intAwayScore?: string | null;
  idHomeTeam?: string;
  idAwayTeam?: string;
};

type SportsTimeline = {
  strTimeline?: string;
  strTimelineDetail?: string;
  strPlayer?: string;
  strAssist?: string;
};

type ApiPlayerSearch = {
  player?: { id?: number; name?: string; firstname?: string; lastname?: string };
  statistics?: { team?: { id?: number } }[];
};

type ApiInjury = {
  type?: string;
  reason?: string;
  player?: { type?: string; reason?: string };
  fixture?: { id?: number; date?: string };
};

type ApiSidelined = {
  type?: string;
  start?: string;
  end?: string;
};

type ApiFixture = {
  fixture?: { id?: number; date?: string };
  league?: { name?: string };
  teams?: { home?: { name?: string }; away?: { name?: string } };
};

type ApiFixturePlayers = {
  team?: { name?: string };
  players?: {
    player?: { id?: number; name?: string };
    statistics?: {
      games?: { rating?: string | null; minutes?: number | null };
      goals?: { total?: number | null; assists?: number | null };
    }[];
  }[];
};
