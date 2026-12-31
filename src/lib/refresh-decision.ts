import { mostRecentSlot } from "./schedule";

export const FIXTURES_SYNC_STALE_MS = 14 * 60 * 60 * 1000;
export const SQUAD_SYNC_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type RefreshDecision = {
  needed: boolean;
  reason: string;
};

export type RefreshDecisionInput = {
  now: Date;
  apiFootballKeyPresent: boolean;
  universeCount: number;
  coveredLeagueIds: number[];
  requiredLeagueIds: number[];
  unvaluedVisibleCount: number;
  footballFetchedAt: string | null;
  newsFetchedAt: string | null;
  lastSuccessAt: string | null;
  apiFootballSnapshotReady: boolean;
  nextPostMatchAt: string | null;
  lastFixturesSyncAt: string | null;
  lastSquadSyncAt: string | null;
  lastInjuriesSyncAt: string | null;
  lastStandingsSyncAt: string | null;
  syncRunStep: string | null;
};

function parseTime(value: string | null | undefined): number {
  if (!value) return Number.NaN;
  return Date.parse(value);
}

export function fixturesSyncIsStale(
  lastFixturesSyncAt: string | null | undefined,
  now = new Date(),
  maxAgeMs = FIXTURES_SYNC_STALE_MS,
): boolean {
  const synced = parseTime(lastFixturesSyncAt ?? null);
  if (!Number.isFinite(synced)) return true;
  return now.getTime() - synced > maxAgeMs;
}

export function healthStatusFromFixturesSync(
  lastFixturesSyncAt: string | null | undefined,
  now = new Date(),
): "ok" | "degraded" {
  return fixturesSyncIsStale(lastFixturesSyncAt, now) ? "degraded" : "ok";
}

function olderThanSlot(value: string | null, slotMs: number): boolean {
  const ts = parseTime(value);
  return !Number.isFinite(ts) || ts < slotMs;
}

/**
 * Decide whether a background refresh should run.
 * Missed slots and post-match windows are evaluated before a valuations-only
 * republish so extra-league players left unpriced cannot starve the daily sync.
 */
export function decideRefresh(input: RefreshDecisionInput): RefreshDecision {
  if (input.apiFootballKeyPresent && input.universeCount < 500) {
    return { needed: true, reason: "universe-missing" };
  }
  if (input.apiFootballKeyPresent) {
    const covered = new Set(input.coveredLeagueIds);
    if (input.requiredLeagueIds.some((id) => !covered.has(id))) {
      return { needed: true, reason: "universe-missing" };
    }
  }

  const snapshotTimes = [input.footballFetchedAt, input.newsFetchedAt]
    .map((value) => (value ? Date.parse(value) : Number.NaN))
    .filter((value) => Number.isFinite(value));
  const lastSuccess = input.lastSuccessAt
    ? Date.parse(input.lastSuccessAt)
    : snapshotTimes.length > 0
      ? Math.min(...snapshotTimes)
      : Number.NaN;

  const slot = mostRecentSlot(input.now);
  const slotMs = slot.getTime();

  if (Number.isFinite(lastSuccess) && lastSuccess < slotMs) {
    return { needed: true, reason: "missed-slot" };
  }

  const postMatchAt = parseTime(input.nextPostMatchAt);
  if (
    Number.isFinite(postMatchAt) &&
    input.now.getTime() >= postMatchAt &&
    (!Number.isFinite(lastSuccess) || lastSuccess < postMatchAt)
  ) {
    return { needed: true, reason: "post-match" };
  }

  if (input.syncRunStep && input.syncRunStep !== "complete") {
    return { needed: true, reason: "sync-incomplete" };
  }

  if (input.apiFootballKeyPresent) {
    if (olderThanSlot(input.lastFixturesSyncAt, slotMs)) {
      return { needed: true, reason: "stale-fixtures-sync" };
    }
    const squadAt = parseTime(input.lastSquadSyncAt);
    const fixturesAt = parseTime(input.lastFixturesSyncAt);
    if (
      Number.isFinite(squadAt) &&
      (!Number.isFinite(fixturesAt) || squadAt > fixturesAt)
    ) {
      return { needed: true, reason: "sync-incomplete" };
    }
    const standingsAt = parseTime(input.lastStandingsSyncAt);
    if (
      Number.isFinite(standingsAt) &&
      (!Number.isFinite(fixturesAt) || standingsAt > fixturesAt)
    ) {
      return { needed: true, reason: "sync-incomplete" };
    }
    const injuriesAt = parseTime(input.lastInjuriesSyncAt);
    if (
      Number.isFinite(fixturesAt) &&
      (!Number.isFinite(injuriesAt) || injuriesAt < fixturesAt)
    ) {
      return { needed: true, reason: "sync-incomplete" };
    }
    if (
      !Number.isFinite(squadAt) ||
      input.now.getTime() - squadAt > SQUAD_SYNC_MAX_AGE_MS
    ) {
      return { needed: true, reason: "stale-squad-sync" };
    }
    // Squads refresh weekly, but a scheduled slot still needs a full sync when
    // the last squad timestamp is older than that slot and fixtures already
    // show the slot did not finish.
    if (olderThanSlot(input.lastSquadSyncAt, slotMs) && olderThanSlot(input.lastFixturesSyncAt, slotMs)) {
      return { needed: true, reason: "stale-squad-sync" };
    }
  }

  if (!input.footballFetchedAt || !input.newsFetchedAt) {
    return { needed: true, reason: "missing-snapshot" };
  }
  if (!Number.isFinite(lastSuccess)) {
    return { needed: true, reason: "never-succeeded" };
  }
  if (input.apiFootballKeyPresent && !input.apiFootballSnapshotReady) {
    return { needed: true, reason: "api-football-missing" };
  }
  // Visible unpriced players, including extra leagues just after the flag is
  // turned on, republish valuations immediately. The caller counts only the
  // currently visible universe, so the next decision is current once those
  // players are priced.
  if (input.unvaluedVisibleCount > 0) {
    return { needed: true, reason: "valuations-missing" };
  }
  return { needed: false, reason: "current" };
}
