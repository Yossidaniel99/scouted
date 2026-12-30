import { sql } from "./db";
import {
  canSpendApiFootball,
  noteApiFootballHeaders,
  recordApiFootballRequest,
  remainingApiFootballBudget,
} from "./api-football-usage";
import { foldName, readCache, writeCache } from "./cache";
import { envUrl, fetchWithTimeout } from "./external-fetch";
import { PLAYERS, type Player } from "./players";
import { mapPool, sleep } from "./pool";
import {
  replaceTrackedFixtures,
  type TrackedFixtureRow,
} from "./refresh-state";
import {
  estimatedMatchEnd,
  isFinishedStatus,
  parseKickoff,
} from "./schedule";
import { readSnapshot, readSnapshotForRefresh, writeSnapshot } from "./snapshots";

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
  /** Full fixture label, e.g. "Barcelona vs Real Sociedad". */
  fixture?: string;
  home?: string;
  away?: string;
  /** False when API-Football lists the player with no minutes in this finished fixture. */
  played?: boolean;
  /** False when the player is absent from the API-Football fixture player list (not in squad). */
  listed?: boolean;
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

const SNAPSHOT_KEY = "football";
const LEGACY_FEED_KEY = "football:feed:v3";
const SPORTS_CONCURRENCY = 1;
const SPORTS_GAP_MS = 1100;
const LEAGUE_IDS = ["4328", "4335", "4332", "4331", "4334", "4337", "4339"];
const TRACKED_TEAM_IDS = new Set(PLAYERS.map((player) => player.sportsDbTeamId));

const API_LEAGUE_IDS: Record<string, number> = {
  "Premier League": 39,
  "La Liga": 140,
  Bundesliga: 78,
  "Serie A": 135,
  "Ligue 1": 61,
  Eredivisie: 88,
  "Süper Lig": 203,
  "Liga MX": 262,
};

const CLUB_NEEDLES: Record<string, string[]> = {
  "Manchester City": ["manchester city", "man city"],
  "Real Madrid": ["real madrid"],
  Barcelona: ["barcelona"],
  Arsenal: ["arsenal"],
  "Bayern Munich": ["bayern munich", "bayern munchen", "bayern"],
  Liverpool: ["liverpool"],
  Chelsea: ["chelsea"],
  "Paris Saint-Germain": ["paris saint germain", "paris saint-germain", "psg"],
  Trabzonspor: ["trabzonspor"],
  "Borussia Dortmund": ["borussia dortmund", "dortmund"],
  Fiorentina: ["fiorentina"],
  Roma: ["roma", "as roma"],
  "Aston Villa": ["aston villa"],
  "Willem II": ["willem ii"],
  "Athletic Club": ["athletic club", "athletic bilbao"],
  Inter: ["inter", "internazionale", "inter milan"],
  Juventus: ["juventus"],
  Tottenham: ["tottenham", "tottenham hotspur", "spurs"],
  "RB Leipzig": ["rb leipzig", "leipzig"],
  Toulouse: ["toulouse"],
  Tijuana: ["tijuana", "club tijuana"],
  Köln: ["koln", "cologne", "fc koln", "1 fc koln"],
};

export function apiFootballKey(): string {
  return process.env.API_FOOTBALL_KEY?.trim() ?? "";
}

export function emptyFootballFeed(): FootballFeed {
  const key = apiFootballKey();
  return {
    fetchedAt: null,
    sportsDbUpdatedAt: null,
    apiFootballUpdatedAt: null,
    apiFootballKeyPresent: Boolean(key),
    apiFootballStatus: key
      ? "API-Football key present; live injury and rating data is loading."
      : "Waiting on an API-Football key. Injury status and match ratings stay hidden until the key is set.",
    clubMatches: {},
    events: [],
    injuries: [],
    games: [],
    notes: [],
  };
}

export async function getFootballFeed(): Promise<FootballFeed> {
  const snapshot = await readSnapshot<FootballFeed>(SNAPSHOT_KEY);
  if (snapshot) {
    return { ...snapshot.payload, fetchedAt: snapshot.fetchedAt };
  }
  const legacy = await readCache<FootballFeed>(LEGACY_FEED_KEY);
  if (legacy) {
    return { ...legacy.payload, fetchedAt: legacy.fetchedAt };
  }
  return emptyFootballFeed();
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

export async function refreshFootballFeed(): Promise<FootballFeed> {
  const stored = await readSnapshotForRefresh<FootballFeed>("football");
  const previous = stored ? { ...stored.payload, fetchedAt: stored.fetchedAt } : emptyFootballFeed();
  const baseline = previous.fetchedAt ? previous : null;
  const notes: string[] = [];
  let clubMatches = baseline?.clubMatches ?? {};
  let events = baseline?.events ?? [];
  let sportsDbUpdatedAt = baseline?.sportsDbUpdatedAt ?? null;
  let fixtures: TrackedFixtureRow[] = [];
  let updated = false;
  let fixturesIncomplete = false;

  try {
    const sports = await refreshSportsDb(baseline);
    updated = true;
    fixturesIncomplete = sports.fixturesIncomplete;
    clubMatches = { ...(baseline?.clubMatches ?? {}) };
    for (const [playerId, match] of Object.entries(sports.clubMatches)) {
      const old = clubMatches[playerId];
      if (!old || match.date >= old.date) clubMatches[playerId] = match;
    }
    events = sports.events.length > 0 ? sports.events : (baseline?.events ?? []);
    sportsDbUpdatedAt = new Date().toISOString();
    notes.push(...sports.notes);
    fixtures = sports.fixtures;
  } catch (error) {
    fixturesIncomplete = true;
    const message = error instanceof Error ? error.message : "unknown error";
    notes.push(`TheSportsDB refresh failed: ${message}`);
    console.error(`[refresh] TheSportsDB failed: ${message}`);
  }

  const key = apiFootballKey();
  let injuries = baseline?.injuries ?? [];
  let games = baseline?.games ?? [];
  let apiFootballUpdatedAt = baseline?.apiFootballUpdatedAt ?? null;
  let apiFootballStatus = key
    ? (baseline?.apiFootballStatus ?? "API-Football key present; refresh pending")
    : "Waiting on an API-Football key. Injury status and match ratings stay hidden until the key is set.";

  if (!key) {
    injuries = [];
    games = [];
    apiFootballUpdatedAt = null;
  } else {
    try {
      const api = await refreshApiFootball(baseline);
      injuries = api.injuries;
      games = api.games;
      apiFootballStatus = api.status;
      if (api.updated) {
        apiFootballUpdatedAt = new Date().toISOString();
        updated = true;
      }
      if (api.incomplete) fixturesIncomplete = true;
      notes.push(...api.notes);
      fixtures = mergeFixtures(fixtures, api.fixtures);
    } catch (error) {
      fixturesIncomplete = true;
      apiFootballStatus = `API-Football refresh failed: ${
        error instanceof Error ? error.message : "unknown error"
      }`;
      notes.push(apiFootballStatus);
      console.error(`[refresh] ${apiFootballStatus}`);
    }
  }

  if (!updated) {
    throw new Error("Football refresh failed: no source returned updated data; previous snapshot retained");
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
  const fetchedAt = await writeSnapshot(SNAPSHOT_KEY, payload);
  await writeCache(LEGACY_FEED_KEY, payload);
  if (fixtures.length > 0) {
    await replaceTrackedFixtures(fixtures, fixturesIncomplete);
  }
  return { ...payload, fetchedAt };
}

function mergeFixtures(
  primary: TrackedFixtureRow[],
  extra: TrackedFixtureRow[],
): TrackedFixtureRow[] {
  const byKey = new Map<string, TrackedFixtureRow>();
  for (const fixture of [...primary, ...extra]) {
    byKey.set(fixture.fixtureKey, fixture);
  }
  return [...byKey.values()];
}

async function refreshSportsDb(previous: FootballFeed | null): Promise<{
  clubMatches: Record<string, ClubMatch>;
  events: MatchEventFact[];
  notes: string[];
  fixtures: TrackedFixtureRow[];
  fixturesIncomplete: boolean;
}> {
  const notes: string[] = [];
  const progress = { successful: 0, upcomingFailed: false };
  const byTeam = new Map<string, ClubMatch>();
  const seenEvents = new Map<string, ClubMatch>();
  const upcoming: SportsEvent[] = [];
  const teamIds = [...TRACKED_TEAM_IDS];

  await mapPool(LEAGUE_IDS, SPORTS_CONCURRENCY, async (leagueId) => {
    try {
      const data = await sportsGet<{ events?: SportsEvent[] | null }>(
        `eventspastleague.php?id=${leagueId}`,
      );
      progress.successful += 1;
      for (const event of data.events ?? []) {
        rememberTeamMatch(byTeam, seenEvents, event);
      }
    } catch (error) {
      notes.push(
        `TheSportsDB league ${leagueId}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  });

  await mapPool(LEAGUE_IDS, SPORTS_CONCURRENCY, async (leagueId) => {
    try {
      const data = await sportsGet<{ events?: SportsEvent[] | null }>(
        `eventsnextleague.php?id=${leagueId}`,
      );
      progress.successful += 1;
      for (const event of data.events ?? []) {
        upcoming.push(event);
      }
    } catch (error) {
      progress.upcomingFailed = true;
      notes.push(
        `TheSportsDB next league ${leagueId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  });

  const missingTeams = teamIds.filter((teamId) => !byTeam.has(teamId));
  if (missingTeams.length > 0) {
    progress.successful += await fetchTeamEvents(missingTeams, byTeam, seenEvents, notes);
  }

  const stillMissing = teamIds.filter((teamId) => !byTeam.has(teamId));
  if (stillMissing.length > 0) {
    await sleep(4000);
    progress.successful += await fetchTeamEvents(stillMissing, byTeam, seenEvents, notes, "retry ");
  }

  if (progress.successful === 0) {
    throw new Error("All TheSportsDB match requests failed");
  }

  const clubMatches: Record<string, ClubMatch> = {};
  for (const player of PLAYERS) {
    const match = byTeam.get(player.sportsDbTeamId);
    if (match) clubMatches[player.id] = match;
  }

  const previousEventIds = new Set(
    (previous?.events ?? []).map((event) => event.eventId),
  );
  const events: MatchEventFact[] = [];
  const failedTimelines: ClubMatch[] = [];
  await mapPool([...seenEvents.values()], SPORTS_CONCURRENCY, async (match) => {
    try {
      events.push(...(await timelineFacts(match, previous, previousEventIds)));
    } catch (error) {
      failedTimelines.push(match);
      notes.push(
        `TheSportsDB timeline ${match.eventId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  });

  if (failedTimelines.length > 0) {
    await sleep(4000);
    for (const match of failedTimelines) {
      try {
        events.push(...(await timelineFacts(match, previous, previousEventIds)));
      } catch (error) {
        notes.push(
          `TheSportsDB timeline retry ${match.eventId}: ${
            error instanceof Error ? error.message : "failed"
          }`,
        );
      }
    }
  }

  return {
    clubMatches,
    events: dedupeEvents(events, previous?.events ?? []),
    notes,
    fixtures: trackedFixturesFromSports(upcoming),
    fixturesIncomplete: progress.upcomingFailed,
  };
}

function trackedFixturesFromSports(events: SportsEvent[]): TrackedFixtureRow[] {
  const fixtures: TrackedFixtureRow[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (!event.idEvent || seen.has(event.idEvent)) continue;
    const homeId = event.idHomeTeam ?? "";
    const awayId = event.idAwayTeam ?? "";
    if (!TRACKED_TEAM_IDS.has(homeId) && !TRACKED_TEAM_IDS.has(awayId)) continue;
    if (isFinishedStatus(event.strStatus)) continue;
    const kickoff = parseKickoff(
      event.strTimestamp ||
        (event.dateEvent ? `${event.dateEvent}T${event.strTime || "00:00:00"}` : null),
    );
    if (!kickoff) continue;
    seen.add(event.idEvent);
    fixtures.push({
      fixtureKey: `sportsdb:${event.idEvent}`,
      source: "TheSportsDB",
      kickoffAt: kickoff.toISOString(),
      estimatedEndAt: estimatedMatchEnd(kickoff).toISOString(),
      homeTeam: event.strHomeTeam ?? null,
      awayTeam: event.strAwayTeam ?? null,
      status: event.strStatus ?? null,
    });
  }
  return fixtures;
}

function dedupeEvents(
  fresh: MatchEventFact[],
  previous: MatchEventFact[],
): MatchEventFact[] {
  const byKey = new Map<string, MatchEventFact>();
  for (const event of [...previous, ...fresh]) {
    byKey.set(`${event.eventId}:${event.playerId}:${event.kind}:${event.detail}`, event);
  }
  return [...byKey.values()];
}

async function fetchTeamEvents(
  teamIds: string[],
  byTeam: Map<string, ClubMatch>,
  seenEvents: Map<string, ClubMatch>,
  notes: string[],
  label = "",
): Promise<number> {
  let successful = 0;
  await mapPool(teamIds, SPORTS_CONCURRENCY, async (teamId) => {
    try {
      const data = await sportsGet<{
        results?: SportsEvent[] | null;
        events?: SportsEvent[] | null;
      }>(`eventslast.php?id=${teamId}`);
      successful += 1;
      const rows = data.results ?? data.events ?? [];
      if (rows.length === 0) {
        notes.push(`TheSportsDB team ${label}${teamId}: no last event returned`);
      }
      for (const event of rows) {
        rememberTeamMatch(byTeam, seenEvents, event);
      }
    } catch (error) {
      notes.push(
        `TheSportsDB team ${label}${teamId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  });
  return successful;
}

async function timelineFacts(
  match: ClubMatch,
  previous: FootballFeed | null,
  previousEventIds: Set<string>,
): Promise<MatchEventFact[]> {
  const cached = await readCache<SportsTimeline[]>(`timeline:${match.eventId}`);
  if (cached?.payload?.length) {
    return cached.payload.flatMap((row) => factsFromTimeline(row, match));
  }
  if (previousEventIds.has(match.eventId)) {
    return (previous?.events ?? []).filter((event) => event.eventId === match.eventId);
  }
  const data = await sportsGet<{ timeline?: SportsTimeline[] | null }>(
    `lookuptimeline.php?id=${match.eventId}`,
  );
  const timeline = data.timeline ?? [];
  if (timeline.length > 0) {
    await writeCache(`timeline:${match.eventId}`, timeline);
  }
  return timeline.flatMap((row) => factsFromTimeline(row, match));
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

async function refreshApiFootball(previous: FootballFeed | null): Promise<{
  injuries: InjuryFact[];
  games: RatedGame[];
  status: string;
  notes: string[];
  updated: boolean;
  incomplete?: boolean;
  fixtures: TrackedFixtureRow[];
}> {

  const result = await loadApiFootballData(previous);
  if (!result.updated && apiFootballKey()) result.incomplete = true;
  return result;
}

async function loadApiFootballData(previous: FootballFeed | null): Promise<{
  status: string;
  injuries: InjuryFact[];
  games: RatedGame[];
  notes: string[];
  updated: boolean;
  incomplete?: boolean;
  fixtures: TrackedFixtureRow[];
}> {
  const notes: string[] = [];
  const previousInjuries = previous?.injuries ?? [];
  const previousGames = previous?.games ?? [];

  if (!(await canSpendApiFootball(4))) {
    const remaining = await remainingApiFootballBudget();
    return {
      injuries: previousInjuries,
      games: previousGames,
      status: `API-Football daily cap is near (${remaining} requests left in the reserved budget). Injury status and match ratings stay on the last snapshot.`,
      notes,
      updated: false,
      fixtures: [],
    };
  }

  const statusProbe = await apiGet<{ response?: unknown[]; errors?: unknown }>(
    "/status",
  );
  if (statusProbe.errors && Object.keys(statusProbe.errors as object).length > 0) {
    return {
      injuries: previousInjuries,
      games: previousGames,
      status: `API-Football rejected the key or request: ${JSON.stringify(statusProbe.errors)}`,
      notes,
      updated: false,
      fixtures: [],
    };
  }

  const season = await detectSeason();
  if (!season) {
    return {
      injuries: previousInjuries,
      games: previousGames,
      status:
        "API-Football key is set, but the 2026 season is not available on this plan. Injury status and match ratings stay hidden.",
      notes,
      updated: false,
      fixtures: [],
    };
  }

  const idMap = await loadApiPlayerIds(season, notes);
  // The universe database is authoritative for linked legacy identities.
  try {
    const linked = await sql<{ id: string; api_player_id: number; api_team_id: number | null }>(
      "select id, api_player_id, api_team_id from players where is_legacy_48 = true and api_player_id is not null and merged_into is null",
    );
    for (const row of linked) {
      idMap[row.id] = row.api_player_id;
      if (row.api_team_id != null) idMap[row.id + ":team"] = row.api_team_id;
    }
  } catch (error) {
    console.warn("[football] could not read linked player identities:", error instanceof Error ? error.message : String(error));
  }
  const teamIds = new Set<number>();
  for (const player of PLAYERS) {
    const teamId = idMap[`${player.id}:team`];
    if (teamId) teamIds.add(teamId);
    if (!idMap[player.id]) {
      notes.push(`API-Football player id not found for ${player.name}`);
    }
  }

  const failedInjuryLeagues = new Set<string>();
  const injuries = await loadLeagueInjuries(season, idMap, notes, failedInjuryLeagues);
  // Upcoming/live fixtures (for post-match scheduling) still come from the league window.
  const rated = await loadLeagueRatedGames(season, idMap, teamIds, notes);
  // Per-player ratings come from each club's own last finished matches, regardless of date.
  const recent = await loadTeamRecentRatedGames(season, idMap, notes);
  const failedInjuryPlayers = new Set(
    PLAYERS.filter((player) => failedInjuryLeagues.has(player.league)).map((player) => player.id),
  );
  const retainedInjuries = previousInjuries.filter(
    (injury) =>
      failedInjuryPlayers.has(injury.playerId) &&
      !injuries.some((fresh) => fresh.playerId === injury.playerId),
  );
  const mergedInjuries = [...injuries, ...retainedInjuries];

  const recentPlayers = new Set(recent.coveredPlayers);
  const retainedGames = previousGames.filter(
    (game) => !recentPlayers.has(game.playerId),
  );
  const mergedGames = [...recent.games, ...retainedGames];

  const leaguesWithApi = [...new Set(PLAYERS.map((player) => player.league))].filter(
    (league) => Boolean(API_LEAGUE_IDS[league]),
  );
  const allFailed =
    rated.failedLeagueCount >= leaguesWithApi.length &&
    failedInjuryLeagues.size >= leaguesWithApi.length;

  return {
    injuries: mergedInjuries.length > 0 ? mergedInjuries : previousInjuries,
    games: mergedGames.length > 0 ? mergedGames : previousGames,
    status: allFailed
      ? "API-Football refresh failed; previous injury and rating data retained"
      : failedInjuryLeagues.size > 0 || rated.incomplete || recent.incomplete
        ? `API-Football partially updated for season ${season}; some previous data retained`
        : `API-Football live for season ${season}`,
    notes,
    updated: !allFailed,
    incomplete: rated.fixturesIncomplete || !rated.fixturesFetched,
    fixtures: rated.fixtures,
  };
}

async function detectSeason(): Promise<number | null> {
  const cached = await readCache<number>("api:season");
  if (cached?.payload) return cached.payload;
  try {
    const data = await apiGet<{
      response?: unknown[];
      errors?: Record<string, string>;
    }>("/leagues?id=39&season=2026");
    const errors = data.errors ?? {};
    const blocked = Object.values(errors).some((value) =>
      /plan|season|access/i.test(String(value)),
    );
    if (!blocked && (data.response?.length ?? 0) > 0) {
      await writeCache("api:season", 2026);
      return 2026;
    }
  } catch {
    return null;
  }
  return null;
}

async function loadApiPlayerIds(
  season: number,
  notes: string[],
): Promise<Record<string, number>> {
  const cached = await readCache<Record<string, number>>("api:player-ids:v2");
  const map = { ...(cached?.payload ?? {}) };
  const missing = PLAYERS.filter(
    (player) => !map[player.id] || !map[`${player.id}:team`],
  );
  if (missing.length === 0) return map;

  const clubTeamIds = await loadApiClubTeamIds(season, notes);
  const clubs = [...new Set(missing.map((player) => player.club))];
  for (const club of clubs) {
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football player lookup stopped near the daily request cap");
      break;
    }
    const teamId = clubTeamIds[club];
    if (!teamId) {
      notes.push(`API-Football team id not found for ${club}`);
      continue;
    }
    try {
      const data = await apiGet<{ response?: ApiSquad[] }>(
        `/players/squads?team=${teamId}`,
      );
      const squad = data.response?.[0]?.players ?? [];
      for (const player of PLAYERS.filter((row) => row.club === club)) {
        const hit = pickSquadPlayer(player, squad);
        if (!hit?.id) continue;
        map[player.id] = hit.id;
        map[`${player.id}:team`] = teamId;
      }
    } catch (error) {
      notes.push(
        `API-Football squad ${club}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  const fallbackClubIds = await loadApiClubTeamIds(season, notes);
  for (const player of PLAYERS) {
    if (map[player.id] && map[`${player.id}:team`]) continue;
    const teamId = fallbackClubIds[player.club];
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football player search stopped near the daily request cap");
      break;
    }
    try {
      const query = encodeURIComponent(
        player.name.normalize("NFD").replace(/\p{M}/gu, ""),
      );
      const data = await apiGet<{ response?: ApiPlayerSearch[] }>(
        teamId
          ? `/players?search=${query}&season=${season}&team=${teamId}`
          : `/players?league=${API_LEAGUE_IDS[player.league] ?? 39}&search=${query}&season=${season}`,
      );
      const hit = pickApiPlayer(player, data.response ?? []);
      if (!hit?.player?.id) {
        notes.push(`API-Football search missed ${player.name}`);
        continue;
      }
      map[player.id] = hit.player.id;
      const hitTeamId = hit.statistics?.[0]?.team?.id ?? teamId;
      if (hitTeamId) map[`${player.id}:team`] = hitTeamId;
    } catch (error) {
      notes.push(
        `API-Football search ${player.name}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  await writeCache("api:player-ids:v2", map);
  return map;
}

async function loadApiClubTeamIds(
  season: number,
  notes: string[],
): Promise<Record<string, number>> {
  const cached = await readCache<Record<string, number>>("api:club-ids");
  const map = { ...(cached?.payload ?? {}) };
  const clubs = [...new Set(PLAYERS.map((player) => player.club))];
  if (clubs.every((club) => map[club])) return map;

  const leagues = [...new Set(PLAYERS.map((player) => player.league))];
  for (const league of leagues) {
    const leagueId = API_LEAGUE_IDS[league];
    if (!leagueId) continue;
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football team lookup stopped near the daily request cap");
      break;
    }
    try {
      const data = await apiGet<{ response?: ApiTeamRow[] }>(
        `/teams?league=${leagueId}&season=${season}`,
      );
      for (const row of data.response ?? []) {
        const teamId = row.team?.id;
        const teamName = row.team?.name;
        if (!teamId || !teamName) continue;
        const club = matchClub(teamName);
        if (club) map[club] = teamId;
      }
    } catch (error) {
      notes.push(
        `API-Football teams ${league}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  await writeCache("api:club-ids", map);
  return map;
}

async function loadLeagueInjuries(
  season: number,
  idMap: Record<string, number>,
  notes: string[],
  failedLeagues: Set<string>,
): Promise<InjuryFact[]> {
  const injuries: InjuryFact[] = [];
  const seen = new Set<string>();
  const leagues = [...new Set(PLAYERS.map((player) => player.league))];

  for (const league of leagues) {
    const leagueId = API_LEAGUE_IDS[league];
    if (!leagueId) continue;
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football injuries stopped near the daily request cap");
      for (const remaining of leagues.slice(leagues.indexOf(league))) failedLeagues.add(remaining);
      break;
    }
    try {
      const data = await apiGet<{ response?: ApiInjury[] }>(
        `/injuries?league=${leagueId}&season=${season}`,
      );
      const byPlayer = new Map<number, ApiInjury[]>();
      for (const row of data.response ?? []) {
        const apiId = row.player?.id;
        if (!apiId) continue;
        const list = byPlayer.get(apiId) ?? [];
        list.push(row);
        byPlayer.set(apiId, list);
      }
      for (const player of PLAYERS) {
        const apiId = idMap[player.id];
        if (!apiId || seen.has(player.id)) continue;
        const current = currentInjury(byPlayer.get(apiId) ?? []);
        if (!current) continue;
        seen.add(player.id);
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
      failedLeagues.add(league);
      notes.push(
        `API-Football injuries ${league}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  return injuries;
}

const RECENT_TEAM_FIXTURES = 30;
const RECENT_GAMES_PER_PLAYER = 5;

type CachedFixturePlayers = {
  finished: boolean;
  rows: ApiFixturePlayers[];
};

/**
 * Ratings from each tracked player's own last played matches (all competitions, any date).
 * Walks the club's last 30 finished fixtures until 5 matches with minutes, and keeps
 * intervening did-not-play fixtures so they can be shown as such.
 * Team fixture lists are fetched once per club per refresh; finished fixture player stats are
 * cached in Postgres and never refetched.
 */
async function loadTeamRecentRatedGames(
  season: number,
  idMap: Record<string, number>,
  notes: string[],
): Promise<{ games: RatedGame[]; coveredPlayers: string[]; incomplete: boolean }> {
  const games: RatedGame[] = [];
  const coveredPlayers: string[] = [];
  let incomplete = false;

  const clubs = [...new Set(PLAYERS.map((player) => player.club))];
  const clubIds = await loadApiClubTeamIds(season, notes);
  const fixturesByTeam = new Map<number, ApiFixture[]>();

  for (const club of clubs) {
    const teamId = clubIds[club];
    if (!teamId) {
      notes.push(`API-Football team id not found for ${club}; recent ratings skipped`);
      incomplete = true;
      continue;
    }
    if (fixturesByTeam.has(teamId)) continue;
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football recent fixtures stopped near the daily request cap");
      incomplete = true;
      break;
    }
    try {
      const data = await apiGet<{ response?: ApiFixture[] }>(
        `/fixtures?team=${teamId}&last=${RECENT_TEAM_FIXTURES}`,
      );
      const finished = (data.response ?? [])
        .filter((fixture) => fixture.fixture?.id && isFinishedStatus(fixture.fixture?.status?.short))
        .sort((a, b) => String(b.fixture?.date ?? "").localeCompare(String(a.fixture?.date ?? "")));
      fixturesByTeam.set(teamId, finished);
    } catch (error) {
      incomplete = true;
      notes.push(
        `API-Football recent fixtures ${club}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  const fixtureIds = new Set<number>();
  for (const list of fixturesByTeam.values()) {
    for (const fixture of list) fixtureIds.add(fixture.fixture!.id!);
  }
  const playersByFixture = new Map<number, ApiFixturePlayers[]>();
  for (const fixtureId of fixtureIds) {
    const cached = await readCache<CachedFixturePlayers | ApiFixturePlayers[]>(
      `api:fixture-players:${fixtureId}`,
    );
    const payload = cached?.payload;
    if (Array.isArray(payload)) {
      if (payload.length > 0) {
        playersByFixture.set(fixtureId, payload);
        continue;
      }
    } else if (payload && payload.finished) {
      if (payload.rows.length > 0) playersByFixture.set(fixtureId, payload.rows);
      continue;
    }
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football fixture ratings stopped near the daily request cap");
      incomplete = true;
      break;
    }
    try {
      const data = await apiGet<{ response?: ApiFixturePlayers[] }>(
        `/fixtures/players?fixture=${fixtureId}`,
      );
      const rows = data.response ?? [];
      // Finished fixtures are cached even when API-Football has no player stats
      // (common for club friendlies), so they are not refetched on every refresh.
      await writeCache(`api:fixture-players:${fixtureId}`, { finished: true, rows });
      if (rows.length > 0) {
        playersByFixture.set(fixtureId, rows);
      } else {
        notes.push(`API-Football fixture ${fixtureId}: no player statistics returned`);
      }
    } catch (error) {
      incomplete = true;
      notes.push(
        `API-Football fixture ${fixtureId}: ${error instanceof Error ? error.message : "failed"}`,
      );
    }
  }

  for (const player of PLAYERS) {
    const apiId = idMap[player.id];
    const teamId = clubIds[player.club] ?? idMap[`${player.id}:team`];
    if (!apiId || !teamId) continue;
    const fixtures = fixturesByTeam.get(teamId);
    if (!fixtures) continue;
    const rows: RatedGame[] = [];
    let missingStats = false;
    let playedCount = 0;
    for (const fixture of fixtures) {
      if (playedCount >= RECENT_GAMES_PER_PLAYER) break;
      const fixtureId = fixture.fixture!.id!;
      const teams = playersByFixture.get(fixtureId);
      if (!teams) {
        missingStats = true;
        continue;
      }
      const home = fixture.teams?.home?.name ?? "Home";
      const away = fixture.teams?.away?.name ?? "Away";
      const isHome = fixture.teams?.home?.id === teamId;
      const base = {
        playerId: player.id,
        fixtureId: String(fixtureId),
        date: fixture.fixture?.date?.slice(0, 10) ?? "",
        opponent: isHome ? away : home,
        competition: fixture.league?.name ?? "Match",
        fixture: `${home} vs ${away}`,
        home,
        away,
        source: "API-Football",
      };
      let found: NonNullable<ApiFixturePlayers["players"]>[number] | null = null;
      for (const team of teams) {
        for (const row of team.players ?? []) {
          if (row.player?.id === apiId) found = row;
        }
      }
      if (!found) {
        rows.push({
          ...base,
          rating: null,
          minutes: null,
          goals: null,
          assists: null,
          played: false,
          listed: false,
        });
        continue;
      }
      const stats = found.statistics?.[0];
      const minutes = stats?.games?.minutes ?? null;
      const played = minutes != null && minutes > 0;
      if (played) playedCount += 1;
      const ratingRaw = stats?.games?.rating;
      const rating = ratingRaw == null || ratingRaw === "" ? null : Number(ratingRaw);
      rows.push({
        ...base,
        rating: played && rating != null && Number.isFinite(rating) ? rating : null,
        minutes,
        goals: played ? (stats?.goals?.total ?? 0) : null,
        assists: played ? (stats?.goals?.assists ?? 0) : null,
        played,
        listed: true,
      });
    }
    if (missingStats && rows.length === 0) continue;
    // If the player did not play in the fetched window, still show the latest club fixtures as did-not-play.
    const shown = playedCount === 0 ? rows.slice(0, 5) : rows;
    coveredPlayers.push(player.id);
    games.push(...shown);
  }

  return { games, coveredPlayers, incomplete };
}

async function loadLeagueRatedGames(
  season: number,
  idMap: Record<string, number>,
  teamIds: Set<number>,
  notes: string[],
): Promise<{
  games: RatedGame[];
  fixtures: TrackedFixtureRow[];
  incomplete: boolean;
  fixturesIncomplete: boolean;
  fixturesFetched: boolean;
  failedLeagueCount: number;
}> {
  let incomplete = false;
  let fixturesIncomplete = false;
  let fetchedLeagues = 0;
  let failedLeagueCount = 0;
  const fixtures: ApiFixture[] = [];
  const seenFixtures = new Set<number>();
  const leagues = [...new Set(PLAYERS.map((player) => player.league))];
  const to = new Date();
  to.setUTCDate(to.getUTCDate() + 2);
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - 8);
  const fromDate = from.toISOString().slice(0, 10);
  const toDate = to.toISOString().slice(0, 10);

  for (const league of leagues) {
    const leagueId = API_LEAGUE_IDS[league];
    if (!leagueId) continue;
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football fixtures stopped near the daily request cap");
      incomplete = true;
      fixturesIncomplete = true;
      failedLeagueCount += leagues.slice(leagues.indexOf(league)).filter(
        (item) => Boolean(API_LEAGUE_IDS[item]),
      ).length;
      break;
    }
    try {
      const data = await apiGet<{ response?: ApiFixture[] }>(
        `/fixtures?league=${leagueId}&season=${season}&from=${fromDate}&to=${toDate}`,
      );
      fetchedLeagues += 1;
      for (const fixture of data.response ?? []) {
        const fixtureId = fixture.fixture?.id;
        const homeId = fixture.teams?.home?.id;
        const awayId = fixture.teams?.away?.id;
        if (!fixtureId || seenFixtures.has(fixtureId)) continue;
        if (!teamIds.has(homeId ?? -1) && !teamIds.has(awayId ?? -1)) continue;
        seenFixtures.add(fixtureId);
        fixtures.push(fixture);
      }
    } catch (error) {
      incomplete = true;
      fixturesIncomplete = true;
      failedLeagueCount += 1;
      notes.push(
        `API-Football fixtures ${league}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  fixtures.sort((a, b) =>
    String(b.fixture?.date ?? "").localeCompare(String(a.fixture?.date ?? "")),
  );

  const games: RatedGame[] = [];
  for (const fixture of fixtures) {
    const fixtureId = fixture.fixture?.id;
    if (!fixtureId) continue;
    if (!isFinishedStatus(fixture.fixture?.status?.short)) continue;
    const cached = await readCache<ApiFixturePlayers[]>(
      `api:fixture-players:${fixtureId}`,
    );
    if (cached?.payload?.length) {
      games.push(...ratedGamesFromFixture(fixture, cached.payload, idMap));
      continue;
    }
    if (!(await canSpendApiFootball(1))) {
      notes.push("API-Football fixture ratings stopped near the daily request cap");
      incomplete = true;
      break;
    }
    try {
      const players = await apiGet<{ response?: ApiFixturePlayers[] }>(
        `/fixtures/players?fixture=${fixtureId}`,
      );
      const rows = players.response ?? [];
      if (rows.length > 0) {
        await writeCache(`api:fixture-players:${fixtureId}`, rows);
      } else {
        incomplete = true;
      }
      games.push(...ratedGamesFromFixture(fixture, rows, idMap));
    } catch (error) {
      incomplete = true;
      notes.push(
        `API-Football fixture ${fixtureId}: ${
          error instanceof Error ? error.message : "failed"
        }`,
      );
    }
  }

  return {
    games,
    fixtures: trackedFixturesFromApi(fixtures),
    incomplete,
    fixturesIncomplete,
    fixturesFetched: fetchedLeagues > 0,
    failedLeagueCount,
  };
}

function trackedFixturesFromApi(fixtures: ApiFixture[]): TrackedFixtureRow[] {
  const rows: TrackedFixtureRow[] = [];
  for (const fixture of fixtures) {
    const fixtureId = fixture.fixture?.id;
    if (!fixtureId || isFinishedStatus(fixture.fixture?.status?.short)) continue;
    const kickoff = parseKickoff(fixture.fixture?.date ?? null);
    if (!kickoff) continue;
    rows.push({
      fixtureKey: `api-football:${fixtureId}`,
      source: "API-Football",
      kickoffAt: kickoff.toISOString(),
      estimatedEndAt: estimatedMatchEnd(kickoff).toISOString(),
      homeTeam: fixture.teams?.home?.name ?? null,
      awayTeam: fixture.teams?.away?.name ?? null,
      status: fixture.fixture?.status?.short ?? null,
    });
  }
  return rows;
}

function matchClub(teamName: string): string | null {
  const folded = foldName(teamName);
  if (!folded) return null;
  for (const [club, needles] of Object.entries(CLUB_NEEDLES)) {
    if (needles.some((needle) => folded === foldName(needle) || folded.includes(foldName(needle)))) {
      return club;
    }
  }
  return PLAYERS.find((player) => foldName(player.club) === folded)?.club ?? null;
}

function pickSquadPlayer(
  player: Player,
  rows: { id?: number; name?: string }[],
): { id?: number; name?: string } | null {
  const wanted = new Set(
    [player.name, ...player.aliases].map((alias) => foldName(alias)),
  );
  const exact = rows.find((row) => wanted.has(foldName(String(row.name ?? ""))));
  if (exact) return exact;
  // Whole-word alias match only, and only when it identifies one squad player.
  // "Rodri" must not match "I. Rodriguez", and "El Mala" must not pick a brother.
  const contained = rows.filter((row) => {
    const name = foldName(String(row.name ?? ""));
    if (!name) return false;
    const padded = " " + name + " ";
    return [...wanted].some((alias) => alias && padded.includes(" " + alias + " "));
  });
  if (contained.length === 1) return contained[0]!;
  // API-Football squads often abbreviate first names ("L. Karl", "A. Gray").
  // Accept a unique squad entry whose surname matches and whose first initial agrees.
  const abbreviated = rows.filter((row) => {
    const parts = foldName(String(row.name ?? "")).split(" ").filter(Boolean);
    if (parts.length < 2 || parts[0]!.length !== 1) return false;
    const initial = parts[0]!;
    const surname = parts.slice(1).join(" ");
    return [...wanted].some((alias) => {
      const words = alias.split(" ").filter(Boolean);
      if (words.length < 2 || words[0]![0] !== initial) return false;
      const aliasSurname = words.slice(1).join(" ");
      return (
        aliasSurname === surname ||
        aliasSurname.endsWith(" " + surname) ||
        surname.endsWith(" " + aliasSurname)
      );
    });
  });
  return abbreviated.length === 1 ? abbreviated[0]! : null;
}

function pickApiPlayer(player: Player, rows: ApiPlayerSearch[]): ApiPlayerSearch | null {
  const wanted = new Set(
    [player.name, ...player.aliases].map((alias) => foldName(alias)),
  );
  const named = rows.filter((row) => {
    const names = [row.player?.name, row.player?.firstname, row.player?.lastname]
      .filter(Boolean)
      .map((value) => foldName(String(value)));
    return names.some((name) => {
      if (wanted.has(name)) return true;
      const padded = " " + name + " ";
      return [...wanted].some((alias) => alias && padded.includes(" " + alias + " "));
    });
  });
  if (named.length === 1) return named[0]!;
  const exact = named.find((row) => {
    const names = [row.player?.name, row.player?.firstname, row.player?.lastname]
      .filter(Boolean)
      .map((value) => foldName(String(value)));
    return names.some((name) => wanted.has(name));
  });
  return exact ?? null;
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
  return (
    [...recent].sort((a, b) =>
      String(b.fixture?.date ?? "").localeCompare(String(a.fixture?.date ?? "")),
    )[0] ?? null
  );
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
let sportsGate: Promise<void> = Promise.resolve();

async function sportsGet<T>(path: string): Promise<T> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await throttleSportsDb();
    try {
      const response = await fetchWithTimeout(`${sportsDbBase()}/${path}`, {
        headers: { "User-Agent": "ExchangeXI/1.0 (play-money simulation)" },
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

async function throttleSportsDb(): Promise<void> {
  const previous = sportsGate;
  let release: () => void = () => undefined;
  sportsGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  const wait = SPORTS_GAP_MS - (Date.now() - lastSportsCall);
  if (wait > 0) await sleep(wait);
  lastSportsCall = Date.now();
  release();
}

let lastApiFootballCall = 0;
let apiFootballGate: Promise<void> = Promise.resolve();
const API_FOOTBALL_GAP_MS = 220;

async function throttleApiFootball(): Promise<void> {
  const previous = apiFootballGate;
  let release: () => void = () => undefined;
  apiFootballGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  const wait = API_FOOTBALL_GAP_MS - (Date.now() - lastApiFootballCall);
  if (wait > 0) await sleep(wait);
  lastApiFootballCall = Date.now();
  release();
}

function apiFootballErrorText(errors: unknown): string {
  if (!errors || typeof errors !== "object") return "";
  return Object.values(errors as Record<string, unknown>).map(String).join(" ");
}

async function apiGet<T>(path: string): Promise<T> {
  const key = apiFootballKey();
  if (!key) throw new Error("API_FOOTBALL_KEY is not set");
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!(await canSpendApiFootball(1))) {
      throw new Error("API-Football daily request cap reached");
    }
    await throttleApiFootball();
    await recordApiFootballRequest();
    try {
      const response = await fetchWithTimeout(apiFootballBase() + path, {
        headers: { "x-apisports-key": key },
      });
      noteApiFootballHeaders(response.headers);
      if (response.status === 429) {
        lastError = new Error("HTTP 429");
        await sleep(1500 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = (await response.json()) as T;
      const errors = (data as { errors?: unknown } | null)?.errors;
      const errorText = apiFootballErrorText(errors);
      if (
        path !== "/status" &&
        !path.startsWith("/leagues") &&
        errors &&
        typeof errors === "object" &&
        Object.keys(errors).length > 0
      ) {
        if (/rate|limit|too many/i.test(errorText)) {
          lastError = new Error("API-Football rate limit");
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw new Error("API-Football returned an error response");
      }
      return data;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("fetch failed");
      if (attempt < 3 && /timeout|fetch failed|HTTP 5/i.test(lastError.message)) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error("API-Football request failed");
}

function sportsDbBase(): string {
  return envUrl(
    "THESPORTSDB_BASE_URL",
    "https://www.thesportsdb.com/api/v1/json/123",
  );
}

function apiFootballBase(): string {
  return envUrl("API_FOOTBALL_BASE_URL", "https://v3.football.api-sports.io");
}

type SportsEvent = {
  idEvent?: string;
  dateEvent?: string;
  strTime?: string;
  strTimestamp?: string;
  strStatus?: string;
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

type ApiSquad = {
  team?: { id?: number; name?: string };
  players?: { id?: number; name?: string }[];
};

type ApiTeamRow = {
  team?: { id?: number; name?: string };
};

type ApiInjury = {
  type?: string;
  reason?: string;
  player?: { id?: number; type?: string; reason?: string };
  fixture?: { id?: number; date?: string };
};

type ApiFixture = {
  fixture?: { id?: number; date?: string; status?: { short?: string } };
  league?: { name?: string };
  teams?: {
    home?: { id?: number; name?: string };
    away?: { id?: number; name?: string };
  };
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
