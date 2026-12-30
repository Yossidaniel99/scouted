const API_FOOTBALL_RESERVE = 200;
const DEFAULT_API_FOOTBALL_DAILY_CAP = 7000;

function apiFootballDailyCap(): number {
  const raw = process.env.API_FOOTBALL_DAILY_CAP?.trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  return DEFAULT_API_FOOTBALL_DAILY_CAP;
}

/**
 * Requests held back from career backfill so the 08:00/20:00 refresh and
 * post-match fixture pulls still have room after the global 200 reserve.
 * A heavy match day can spend ~220 fixture-player calls plus standings,
 * fixtures, injuries, and a weekly squad sweep.
 */
export const CAREER_BACKFILL_DAILY_OPS_RESERVE = 800;

export const CAREER_BACKFILL_SLICE = 40;

export function usableApiFootballLimit(cap = apiFootballDailyCap()): number {
  const reserve = Math.min(API_FOOTBALL_RESERVE, Math.floor(cap / 2));
  return Math.max(1, cap - reserve);
}

/** How many API-Football requests career backfill may spend right now. */
export function careerBackfillBudget(
  remainingAfterGlobalReserve: number,
  dailyOpsReserve = CAREER_BACKFILL_DAILY_OPS_RESERVE,
): number {
  if (!Number.isFinite(remainingAfterGlobalReserve)) return 0;
  return Math.max(0, Math.floor(remainingAfterGlobalReserve) - Math.max(0, dailyOpsReserve));
}

export type BackfillEstimateInput = {
  playerCount: number;
  meanListedSeasons: number;
  alreadyStoredSeasonsPerPlayer: number;
  standingsLeagueSeasons?: number;
};

export type BackfillEstimate = {
  requestsPerPlayer: number;
  totalRequests: number;
  dailyBackfillCapacity: number;
  daysNeeded: number;
};

/**
 * Per player: 1× /players/seasons, 1× /transfers, plus one /players?id&season
 * call for each listed season that is not already stored.
 */
export function estimateCareerBackfill(input: BackfillEstimateInput): BackfillEstimate {
  const extraSeasons = Math.max(0, input.meanListedSeasons - input.alreadyStoredSeasonsPerPlayer);
  const requestsPerPlayer = 2 + extraSeasons;
  const standings = input.standingsLeagueSeasons ?? 0;
  const totalRequests = Math.round(input.playerCount * requestsPerPlayer + standings);
  const dailyBackfillCapacity = Math.max(
    1,
    usableApiFootballLimit() - CAREER_BACKFILL_DAILY_OPS_RESERVE,
  );
  const daysNeeded = Math.max(1, Math.ceil(totalRequests / dailyBackfillCapacity));
  return { requestsPerPlayer, totalRequests, dailyBackfillCapacity, daysNeeded };
}

export function compareBackfillPriority(
  a: { price: number; volume7d: number; id: string },
  b: { price: number; volume7d: number; id: string },
): number {
  if (b.price !== a.price) return b.price - a.price;
  if (b.volume7d !== a.volume7d) return b.volume7d - a.volume7d;
  return a.id.localeCompare(b.id);
}
