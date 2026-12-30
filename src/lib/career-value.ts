import { computeAgeFromBirthDate } from "./club-meta";
import { europeanSeasonYear, seasonEndDateForLeague } from "./league-season";
import {
  buildSeasonBaseline,
  computeExchangeXIValue,
  type PositionGroup,
  type SeasonStatSlice,
} from "./valuation";

export const CAREER_VALUE_METHOD = "season_backcalc_v1.3";
export const CURRENT_SEASON = europeanSeasonYear();

export type CareerSeasonStat = {
  season: number;
  leagueId: number | null;
  teamId: number | null;
  minutes: number;
  rating: number | null;
  goals: number;
  assists: number;
  teamPlayed: number | null;
  appearances?: number;
};

export type HistoricalStanding = {
  leagueId: number;
  season: number;
  teamId: number;
  standingRank: number | null;
  points: number | null;
  played: number | null;
  teamCount: number | null;
};

export type CareerValuePoint = {
  asOf: string;
  season: number;
  modelValue: number;
  method: string;
  inputs: Record<string, unknown>;
};

export function seasonEndDate(
  season: number,
  currentSeason = CURRENT_SEASON,
  today?: string,
  leagueId?: number | null,
): string {
  return seasonEndDateForLeague(season, leagueId, currentSeason, today);
}

function sliceFrom(stat: CareerSeasonStat): SeasonStatSlice {
  return {
    season: stat.season,
    minutes: stat.minutes,
    rating: stat.rating,
    goals: stat.goals,
    assists: stat.assists,
    teamPlayed: stat.teamPlayed,
  };
}

function primaryStat(rows: CareerSeasonStat[]): CareerSeasonStat | null {
  const played = rows.filter((row) => row.minutes > 0);
  if (played.length === 0) return null;
  return [...played].sort((a, b) => b.minutes - a.minutes)[0] ?? null;
}

/**
 * Back-calculate Exchange XI Value for each stored senior season.
 * Missing seasons stay missing: no interpolation and no invented stats.
 * Recent-form progression is omitted because last-5 match logs are not stored
 * for historical seasons.
 */
export function backcalcCareerValues(input: {
  birthDate: string | null;
  positionGroup: PositionGroup;
  seasons: CareerSeasonStat[];
  standings?: HistoricalStanding[];
  currentSeason?: number;
  today?: string;
}): CareerValuePoint[] {
  const currentSeason = input.currentSeason ?? CURRENT_SEASON;
  const bySeason = new Map<number, CareerSeasonStat[]>();
  for (const row of input.seasons) {
    const list = bySeason.get(row.season) ?? [];
    list.push(row);
    bySeason.set(row.season, list);
  }

  const seasons = [...bySeason.keys()].sort((a, b) => a - b);
  const standingByKey = new Map<string, HistoricalStanding>();
  for (const row of input.standings ?? []) {
    standingByKey.set(`${row.leagueId}:${row.season}:${row.teamId}`, row);
  }

  const points: CareerValuePoint[] = [];
  for (const season of seasons) {
    const primary = primaryStat(bySeason.get(season) ?? []);
    if (!primary) continue;
    const asOf = seasonEndDate(season, currentSeason, input.today, primary.leagueId);
    const age = computeAgeFromBirthDate(input.birthDate, asOf);
    if (age != null && age < 16) continue;

    const prev1 = primaryStat(bySeason.get(season - 1) ?? []);
    const prev2 = primaryStat(bySeason.get(season - 2) ?? []);
    const baseline = buildSeasonBaseline([
      sliceFrom(primary),
      prev1 ? sliceFrom(prev1) : null,
      prev2 ? sliceFrom(prev2) : null,
    ]);

    const standing =
      primary.leagueId != null && primary.teamId != null
        ? standingByKey.get(`${primary.leagueId}:${season}:${primary.teamId}`)
        : undefined;

    const breakdown = computeExchangeXIValue({
      age,
      positionGroup: input.positionGroup,
      leagueId: primary.leagueId,
      standingRank: standing?.standingRank ?? null,
      leagueTeamCount: standing?.teamCount ?? null,
      teamPlayed: standing?.played ?? primary.teamPlayed,
      teamPoints: standing?.points ?? null,
      seasonMinutes: primary.minutes,
      seasonRating: primary.rating,
      seasonGoals: primary.goals,
      seasonAssists: primary.assists,
      recentAvgRating: null,
      recentGamesCount: 0,
      recentMinutes: 0,
      baseline,
    });

    points.push({
      asOf,
      season,
      modelValue: breakdown.modelValue,
      method: CAREER_VALUE_METHOD,
      inputs: {
        age,
        leagueId: primary.leagueId,
        teamId: primary.teamId,
        minutes: primary.minutes,
        rating: primary.rating,
        goals: primary.goals,
        assists: primary.assists,
        baselineSeasons: baseline?.seasonsUsed ?? [season],
        standingRank: standing?.standingRank ?? null,
        progression: 0,
      },
    });
  }
  return points;
}

const FEE_RE = /([\d]+(?:[.,]\d+)?)\s*([mk])?/i;

/** Parse API-Football transfer type strings such as "€ 60M". Loans/free/unknown stay null. */
export function parseTransferFeeMillions(type: string | null | undefined): number | null {
  if (!type) return null;
  const raw = type.trim();
  if (!raw) return null;
  if (/loan|free|n\/?a|swap|unknown/i.test(raw) && !/\d/.test(raw)) return null;
  if (/^(loan|free|n\/?a|-)$/i.test(raw)) return null;
  const match = raw.replace(/,/g, "").match(FEE_RE);
  if (!match) return null;
  const amount = Number(match[1]!.replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = (match[2] ?? "m").toLowerCase();
  const millions = unit === "k" ? amount / 1000 : amount;
  return Math.round(millions * 1000) / 1000;
}
