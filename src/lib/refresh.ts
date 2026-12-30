import { asNumber, sql, withRefreshLock } from "./db";
import { apiFootballKey, refreshFootballFeed, type FootballFeed } from "./football";
import { refreshNewsFeed } from "./news";
import {
  markRefreshAttempt,
  markRefreshSuccess,
  nextTrackedPostMatchAt,
  readRefreshState,
} from "./refresh-state";
import { mostRecentSlot, nextSlot } from "./schedule";
import { readSnapshot } from "./snapshots";
import {
  publishDailyValuations,
  runUniverseSync,
  seedLegacyPlayersIfNeeded,
} from "./universe-sync";
import { careerBackfillProgress, startCareerBackfillDrain } from "./career-backfill";
import { SYNC_LEAGUES } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { runLeagueCalibration } from "./league-calibration";
import { rebuildCareerValuesFromStoredStats } from "./career-store";
import { loadPriorSeasonStatsIfNeeded } from "./prior-seasons";
import { repairDisplayedQuotesFromHistory } from "./quote-repair";
import { runCompetitionMaintenance } from "./bots";

type RefreshDecision = {
  needed: boolean;
  reason: string;
};

type RefreshLoopState = {
  started: boolean;
  running: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  retryAt: number | null;
  failures: number;
  pending: { news: boolean; football: boolean; startedAt: number } | null;
};

const globalState = globalThis as unknown as { scoutedRefresh?: RefreshLoopState };

function state(): RefreshLoopState {
  globalState.scoutedRefresh ??= {
    started: false,
    running: null,
    timer: null,
    retryAt: null,
    failures: 0,
    pending: null,
  };
  return globalState.scoutedRefresh;
}

export async function refreshDecision(now = new Date()): Promise<RefreshDecision> {
  const [football, news, refreshState, universeCountRows, unvaluedRows, universeLeagueRows] = await Promise.all([
    readSnapshot("football"),
    readSnapshot("news"),
    readRefreshState(),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from players where active = true and api_player_id is not null",
    ).catch(() => [{ cnt: 0 }]),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from players where active = true and price_valued = false",
    ).catch(() => [{ cnt: 0 }]),
    sql<{ league_id: number }>(
      "select distinct league_id from players where active = true and league_id is not null",
    ).catch(() => []),
  ]);

  if (apiFootballKey() && asNumber(universeCountRows[0]?.cnt ?? 0) < 500) {
    return { needed: true, reason: "universe-missing" };
  }
  if (apiFootballKey()) {
    const covered = new Set(universeLeagueRows.map((row) => row.league_id));
    if (SYNC_LEAGUES.some((league) => !covered.has(league.id))) {
      return { needed: true, reason: "universe-missing" };
    }
  }
  if (asNumber(unvaluedRows[0]?.cnt ?? 0) > 0) {
    return { needed: true, reason: "valuations-missing" };
  }
  if (!football || !news) {
    return { needed: true, reason: "missing-snapshot" };
  }
  const snapshotTimes = [football.fetchedAt, news.fetchedAt]
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value));
  const lastSuccess = refreshState.lastSuccessAt
    ? Date.parse(refreshState.lastSuccessAt)
    : snapshotTimes.length > 0
      ? Math.min(...snapshotTimes)
      : Number.NaN;
  if (!Number.isFinite(lastSuccess)) {
    return { needed: true, reason: "never-succeeded" };
  }
  if (apiFootballKey()) {
    const feed = football.payload as Partial<FootballFeed> | null;
    if (!feed?.apiFootballKeyPresent || !feed.apiFootballUpdatedAt) {
      return { needed: true, reason: "api-football-missing" };
    }
  }
  const slot = mostRecentSlot(now);
  if (lastSuccess < slot.getTime()) {
    return { needed: true, reason: "missed-slot" };
  }
  const postMatchAt = refreshState.nextPostMatchAt
    ? Date.parse(refreshState.nextPostMatchAt)
    : Number.NaN;
  if (Number.isFinite(postMatchAt) && now.getTime() >= postMatchAt && lastSuccess < postMatchAt) {
    return { needed: true, reason: "post-match" };
  }
  return { needed: false, reason: "current" };
}

export function ensureRefreshLoop(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const current = state();
  if (current.started) return;
  current.started = true;
  void bootRefreshLoop();
}

const RETRY_DELAY_MS = 10 * 60 * 1000;
const MAX_RETRIES = 3;

function scheduleRetry(delay = RETRY_DELAY_MS): void {
  const current = state();
  current.failures += 1;
  if (current.failures <= MAX_RETRIES) {
    current.retryAt = Date.now() + delay * current.failures;
    console.log(`[refresh] retry ${current.failures}/${MAX_RETRIES} scheduled`);
  } else {
    current.retryAt = null;
    console.error("[refresh] retries exhausted; waiting for the next scheduled refresh");
  }
}

async function bootRefreshLoop(): Promise<void> {
  try {
    await seedLegacyPlayersIfNeeded();
  } catch (error) {
    console.error(
      `[refresh] legacy seed failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const decision = await refreshDecision();
    if (decision.needed) {
      await runRefresh(`boot:${decision.reason}`);
    } else {
      console.log("[refresh] skip boot; snapshot is current");
    }
  } catch (error) {
    console.error(
      `[refresh] boot failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    scheduleRetry();
  }
  try {
    await publishDailyValuations();
  } catch (error) {
    console.error(
      "[price-history] recording failed: " +
        (error instanceof Error ? error.message : "unknown error"),
    );
  }
  await runCareerMaintenance("boot");
  await runCompetitionMaintenance("boot");
  await armNextWake();
}

async function armNextWake(): Promise<void> {
  const current = state();
  if (current.timer) clearTimeout(current.timer);
  let wakeAt = nextSlot(new Date()).getTime();
  try {
    const now = new Date();
    const refreshState = await readRefreshState();
    let postMatchAt = refreshState.nextPostMatchAt
      ? Date.parse(refreshState.nextPostMatchAt)
      : Number.POSITIVE_INFINITY;
    if (Number.isFinite(postMatchAt) && postMatchAt <= now.getTime()) {
      const following = await nextTrackedPostMatchAt(now);
      postMatchAt = following ? Date.parse(following) : Number.POSITIVE_INFINITY;
    }
    wakeAt = nextSlot(now).getTime();
    if (Number.isFinite(postMatchAt)) wakeAt = Math.min(wakeAt, postMatchAt);
    try {
      const progress = await careerBackfillProgress();
      if (progress.pending > 0) {
        wakeAt = Math.min(wakeAt, Date.now() + 2 * 60 * 1000);
      }
    } catch {
      // Career tables may not exist until migrations finish.
    }
  } catch (error) {
    console.error(
      `[refresh] scheduling failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  if (current.retryAt != null) wakeAt = Math.min(wakeAt, current.retryAt);
  const delay = Math.max(1000, wakeAt - Date.now());
  current.timer = setTimeout(() => {
    void onWake();
  }, delay);
  current.timer.unref?.();
  console.log(
    `[refresh] next wake in ${Math.round(delay / 1000)}s (${new Date(wakeAt).toISOString()})`,
  );
}

async function onWake(): Promise<void> {
  const current = state();
  const isRetry = current.retryAt != null && Date.now() >= current.retryAt - 1000;
  if (isRetry) current.retryAt = null;
  try {
    const decision = await refreshDecision();
    if (decision.needed) {
      await runRefresh(isRetry ? "retry" : decision.reason);
    } else {
      console.log(`[refresh] skip wake; ${decision.reason}`);
    }
  } catch (error) {
    console.error(
      `[refresh] wake failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    scheduleRetry();
  }
  await runCareerMaintenance("wake");
  await runCompetitionMaintenance("wake");
  await armNextWake();
}

async function runCareerMaintenance(reason: string): Promise<void> {
  try {
    await loadPriorSeasonStatsIfNeeded();
  } catch (error) {
    console.warn(
      `[career] prior season load failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
  try {
    await repairDisplayedQuotesFromHistory();
  } catch (error) {
    console.warn(
      `[quotes] rebaseline failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
  try {
    const rebuilt = await rebuildCareerValuesFromStoredStats(800);
    if (rebuilt > 0) console.log(`[career] rebuilt stored values for ${rebuilt} players`);
  } catch (error) {
    console.warn(
      `[career] value rebuild failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
  try {
    const progress = await careerBackfillProgress();
    if (progress.pending > 0 || progress.total === 0) {
      console.log(
        `[career] starting backfill drain (${reason}): pending=${progress.pending}, complete=${progress.complete}/${progress.total}`,
      );
      startCareerBackfillDrain(reason);
    }
  } catch (error) {
    console.warn(
      `[career] backfill failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
  try {
    await runLeagueCalibration(extraLeaguesEnabled());
  } catch (error) {
    console.warn(
      `[calibration] failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
}

export async function runRefresh(reason: string): Promise<void> {
  const current = state();
  if (current.running) return current.running;
  current.running = (async () => {
    const acquired = await withRefreshLock(async () => {
      const decision = await refreshDecision();
      if (!decision.needed) {
        console.log("[refresh] skip; snapshot is current");
        current.pending = null;
        current.retryAt = null;
        current.failures = 0;
        return;
      }
      console.log(`[refresh] start (${reason})`);
      const startedAt = Date.now();
      let news = true;
      let football = true;
      const pending = current.pending;
      if (reason === "retry" && pending) {
        const refreshState = await readRefreshState();
        const postMatchAt = refreshState.nextPostMatchAt
          ? Date.parse(refreshState.nextPostMatchAt)
          : Number.NaN;
        const newSlot = mostRecentSlot(new Date()).getTime() > pending.startedAt;
        const newPostMatch =
          Number.isFinite(postMatchAt) &&
          postMatchAt > pending.startedAt &&
          postMatchAt <= startedAt;
        if (!newSlot && !newPostMatch) {
          news = pending.news;
          football = pending.football;
        }
      }

      await markRefreshAttempt(reason).catch((error: unknown) => {
        console.error(
          `[refresh] could not record attempt: ${
            error instanceof Error ? error.message : "unknown error"
          }`,
        );
      });

      const valuationsOnly = decision.reason === "valuations-missing";
      const universeOnly = decision.reason === "universe-missing";
      const [newsResult, universeResult, legacyFootballResult] = await Promise.allSettled([
        news && !valuationsOnly ? refreshNewsFeed() : Promise.resolve(null),
        football && !valuationsOnly && apiFootballKey() ? runUniverseSync() : Promise.resolve(null),
        football && !valuationsOnly && !universeOnly ? refreshFootballFeed() : Promise.resolve(null),
      ]);

      for (const result of [newsResult, universeResult, legacyFootballResult]) {
        if (result.status === "rejected") {
          const message =
            result.reason instanceof Error ? result.reason.message : "unknown error";
          console.error(`[refresh] job failed: ${message}`);
        }
      }
      const newsFailed = newsResult.status === "rejected";
      const footballFailed =
        universeResult.status === "rejected" || legacyFootballResult.status === "rejected";
      if (!newsFailed && !footballFailed) {
        const nextPostMatchAt = await nextTrackedPostMatchAt();
        await markRefreshSuccess(reason, nextPostMatchAt);
        current.pending = null;
        current.retryAt = null;
        current.failures = 0;
      } else {
        current.pending = {
          news: newsFailed,
          football: footballFailed,
          startedAt: reason === "retry" && pending ? pending.startedAt : startedAt,
        };
        if (reason !== "retry") current.failures = 0;
        scheduleRetry();
      }
      try {
        await publishDailyValuations();
      } catch (error) {
        console.error(
          "[price-history] recording failed: " +
            (error instanceof Error ? error.message : "unknown error"),
        );
      }
      await runCareerMaintenance(`refresh:${reason}`);
      await runCompetitionMaintenance(`refresh:${reason}`);
      console.log(`[refresh] done (${reason})`);
    });
    if (!acquired) {
      console.log("[refresh] another process holds the refresh lock");
      scheduleRetry(2 * 60 * 1000);
    }
  })().finally(() => {
    current.running = null;
  });
  return current.running;
}
