import { CAREER_BACKFILL_DAILY_OPS_RESERVE, usableApiFootballLimit } from "./career-backfill-budget";

/** Same operations reserve as career backfill: keep refresh and post-match pulls funded. */
export const RECONSTRUCTION_DAILY_OPS_RESERVE = CAREER_BACKFILL_DAILY_OPS_RESERVE;

export function reconstructionBackfillBudget(
  remainingAfterGlobalReserve: number,
  dailyOpsReserve = RECONSTRUCTION_DAILY_OPS_RESERVE,
): number {
  if (!Number.isFinite(remainingAfterGlobalReserve)) return 0;
  return Math.max(0, Math.floor(remainingAfterGlobalReserve) - Math.max(0, dailyOpsReserve));
}

export type ReconstructionEstimateInput = {
  leagueCount: number;
  seasons: number;
  finishedFixturesNeeded: number;
  alreadyFetchedFixtures: number;
  injuryCalls?: number;
  standingCalls?: number;
};

export type ReconstructionEstimate = {
  fixtureListCalls: number;
  fixturePlayerCalls: number;
  injuryCalls: number;
  standingCalls: number;
  totalRequests: number;
  dailyCapacity: number;
  daysNeeded: number;
};

/**
 * Fixture lists are one call per league-season. Each finished fixture that is
 * not already stored needs one /fixtures/players call. Injuries and prior-season
 * standings are one call per league-season.
 */
export function estimateReconstructionBackfill(
  input: ReconstructionEstimateInput,
): ReconstructionEstimate {
  const fixtureListCalls = Math.max(0, input.leagueCount * input.seasons);
  const fixturePlayerCalls = Math.max(0, input.finishedFixturesNeeded - input.alreadyFetchedFixtures);
  const injuryCalls = input.injuryCalls ?? fixtureListCalls;
  const standingCalls = input.standingCalls ?? input.leagueCount;
  const totalRequests = fixtureListCalls + fixturePlayerCalls + injuryCalls + standingCalls;
  const dailyCapacity = Math.max(1, usableApiFootballLimit() - RECONSTRUCTION_DAILY_OPS_RESERVE);
  const daysNeeded = Math.max(1, Math.ceil(totalRequests / dailyCapacity));
  return {
    fixtureListCalls,
    fixturePlayerCalls,
    injuryCalls,
    standingCalls,
    totalRequests,
    dailyCapacity,
    daysNeeded,
  };
}

export function shouldContinueReconstructionDrain(input: {
  pendingFixtures: number;
  pendingPlayers: number;
  processed: number;
  spentBudget: number;
}): boolean {
  if (input.pendingFixtures <= 0 && input.pendingPlayers <= 0) return false;
  return input.processed > 0 || input.spentBudget > 0;
}
