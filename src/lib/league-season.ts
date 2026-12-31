import { TRADEABLE_LEAGUE_BY_ID, type TopLeague } from "./club-meta";

export type LeagueSeasonInfo = {
  leagueId: number;
  season: number;
  start: string | null;
  end: string | null;
  current: boolean;
};

type ApiSeason = {
  year?: number;
  start?: string;
  end?: string;
  current?: boolean;
};

type ApiLeagueItem = {
  league?: { id?: number; name?: string };
  seasons?: ApiSeason[];
};

/** European seasons are named for the year they start (July–June). */
export function europeanSeasonYear(now = new Date()): number {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  return month >= 7 ? year : year - 1;
}

export function heuristicSeasonYear(league: TopLeague, now = new Date()): number {
  void league;
  return europeanSeasonYear(now);
}

export function pickSeasonFromApi(
  seasons: ApiSeason[] | undefined,
  today: string,
  fallback: number,
): LeagueSeasonInfo | null {
  if (!seasons || seasons.length === 0) return null;
  const dated = seasons
    .filter((season) => typeof season.year === "number")
    .map((season) => ({
      year: season.year as number,
      start: season.start ?? null,
      end: season.end ?? null,
      current: Boolean(season.current),
    }))
    .sort((a, b) => a.year - b.year);

  const started = dated.filter((season) => !season.start || season.start <= today);
  const currentStarted = started.find((season) => season.current);
  const chosen = currentStarted ?? started[started.length - 1];
  if (!chosen) {
    return { leagueId: 0, season: fallback, start: null, end: null, current: false };
  }
  return {
    leagueId: 0,
    season: chosen.year,
    start: chosen.start,
    end: chosen.end,
    current: chosen.current,
  };
}

export function seasonEndDateForLeague(
  season: number,
  leagueId: number | null | undefined,
  currentSeason: number,
  today?: string,
): string {
  if (season >= currentSeason && today) return today.slice(0, 10);
  const league = leagueId != null ? TRADEABLE_LEAGUE_BY_ID.get(leagueId) : undefined;
  if (league?.calendar === "calendar") return `${season}-12-15`;
  return `${season + 1}-05-31`;
}

export function parseLeagueSeasonPayload(
  leagueId: number,
  payload: ApiLeagueItem[] | undefined,
  today: string,
  fallback: number,
): LeagueSeasonInfo {
  const item = payload?.find((row) => row.league?.id === leagueId) ?? payload?.[0];
  const picked = pickSeasonFromApi(item?.seasons, today, fallback);
  return {
    leagueId,
    season: picked?.season ?? fallback,
    start: picked?.start ?? null,
    end: picked?.end ?? null,
    current: picked?.current ?? false,
  };
}
