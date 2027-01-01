import { asNumber, sql } from "./db";
import { runOutsideBackgroundJob, withBackgroundJob } from "./job-lock";
import { yieldIfHeapHigh } from "./memory";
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
  readUniverseSyncState,
  runUniverseSync,
  seedLegacyPlayersIfNeeded,
} from "./universe-sync";
import { careerBackfillProgress } from "./career-backfill";
import { reconstructionProgress } from "./price-reconstruction-store";
import { SYNC_LEAGUES, visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { runLeagueCalibrationAfterDailySync } from "./league-calibration";
import { rebuildCareerValuesFromStoredStats } from "./career-store";
import { loadPriorSeasonStatsIfNeeded } from "./prior-seasons";
import { repairDisplayedQuotesFromHistory } from "./quote-repair";
import { runCompetitionMaintenance } from "./bots";
import { decideRefresh, type RefreshDecision } from "./refresh-decision";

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

function isoOrNull(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export async function refreshDecision(now = new Date()): Promise<RefreshDecision> {
  const visibleIds = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const [football, news, refreshState, universeCountRows, unvaluedRows, universeLeagueRows, syncState] = await Promise.all([
    readSnapshot("football"),
    readSnapshot("news"),
    readRefreshState(),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from players where active = true and api_player_id is not null",
    ).catch(() => [{ cnt: 0 }]),
    sql<{ cnt: string | number }>(
      `select count(*) as cnt from players
       where active = true and price_valued = false
         and league_id = any($1::int[])`,
      [visibleIds],
    ).catch(() => [{ cnt: 0 }]),
    sql<{ league_id: number }>(
      "select distinct league_id from players where active = true and league_id is not null",
    ).catch(() => []),
    readUniverseSyncState(),
  ]);

  const feed = football?.payload as Partial<FootballFeed> | null;
  return decideRefresh({
    now,
    apiFootballKeyPresent: Boolean(apiFootballKey()),
    universeCount: asNumber(universeCountRows[0]?.cnt ?? 0),
    coveredLeagueIds: universeLeagueRows.map((row) => row.league_id),
    requiredLeagueIds: SYNC_LEAGUES.map((league) => league.id),
    unvaluedVisibleCount: asNumber(unvaluedRows[0]?.cnt ?? 0),
    footballFetchedAt: football?.fetchedAt ?? null,
    newsFetchedAt: news?.fetchedAt ?? null,
    lastSuccessAt: refreshState.lastSuccessAt,
    apiFootballSnapshotReady: Boolean(feed?.apiFootballKeyPresent && feed.apiFootballUpdatedAt),
    nextPostMatchAt: refreshState.nextPostMatchAt,
    lastFixturesSyncAt: isoOrNull(syncState?.last_fixtures_sync_at),
    lastSquadSyncAt: isoOrNull(syncState?.last_squad_sync_at),
    lastInjuriesSyncAt: isoOrNull(syncState?.last_injuries_sync_at),
    lastStandingsSyncAt: isoOrNull(syncState?.last_standings_sync_at),
    syncRunStep: syncState?.sync_run_step ?? null,
  });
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
  // Slim after startup without delaying refreshes or recommendation rebuilds.
  runOutsideBackgroundJob(() => {
    void (async () => {
      try {
        const { shrinkStoredReconstruction, vacuumReconstructionStorage } = await import(
          "./reconstruction-slim"
        );
        const deleted = await shrinkStoredReconstruction();
        if (deleted > 0) {
          console.log(`[storage] slimmed ${deleted} daily reconstruction rows`);
          await vacuumReconstructionStorage();
        }
      } catch (error) {
        console.warn(
          `[storage] reconstruction slim failed: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    })();
  });
  try {
    await seedLegacyPlayersIfNeeded();
  } catch (error) {
    console.error(
      `[refresh] legacy seed failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { repairOverCapDailyMoves } = await import("./quote-repair");
    await repairOverCapDailyMoves();
  } catch (error) {
    console.error(
      `[price] boot rounding repair failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.error(
      `[recs] boot rebuild failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  try {
    const { repairInvalidPlayerAges } = await import("./player-age-repair");
    const repaired = await repairInvalidPlayerAges();
    if (repaired.repaired > 0) {
      console.log(
        `[age] boot repair updated ${repaired.repaired} players; queued ${repaired.queuedResets} resets`,
      );
    }
  } catch (error) {
    console.warn(
      `[age] boot repair failed: ${error instanceof Error ? error.message : "unknown error"}`,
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
  let bootValuationOk = false;
  try {
    await publishDailyValuations();
    bootValuationOk = true;
  } catch (error) {
    console.error(
      "[price-history] recording failed: " +
        (error instanceof Error ? error.message : "unknown error"),
    );
  }
  try {
    const { runPriceRealignmentOnce, runCorrectedTargetRealignmentOnce, runDampedTargetRealignmentOnce } = await import("./price-realignment");
    const realignment = await runPriceRealignmentOnce();
    const corrected = bootValuationOk
      ? await runCorrectedTargetRealignmentOnce()
      : { key: "price_realign_corrected_targets_v1", status: "skipped-lock" as const };
    if (!bootValuationOk) {
      console.warn("[realign] corrected-targets deferred until valuations succeed");
    }
    if (corrected.status === "done") {
      console.log("[realign] corrected-targets completed", JSON.stringify({
        realigned: corrected.realigned,
        up: corrected.up,
        down: corrected.down,
        skippedHumanHeld: corrected.skippedHumanHeld ?? [],
      }));
    } else if (corrected.status === "skipped-lock") {
      console.warn("[realign] corrected-targets skipped: background lock busy; will retry on next boot");
    }
    let repairsDone = false;
    try {
      const { refreshTransfersOnce, repairMatchLogsOnce } = await import("./data-repair");
      const transfers = await refreshTransfersOnce();
      const logs = await repairMatchLogsOnce();
      repairsDone = transfers?.status === "done" && logs?.status === "done";
      if (repairsDone && bootValuationOk) {
        const { rebuildCareerValuesFromStoredStats } = await import("./career-store");
        let rebuilt = 0;
        for (let i = 0; i < 20; i += 1) {
          const n = await rebuildCareerValuesFromStoredStats(400);
          rebuilt += n;
          if (n === 0) break;
        }
        if (rebuilt > 0) console.log("[repair] career values rebuilt for " + rebuilt + " players");
        await publishDailyValuations();
      }
    } catch (error) {
      console.warn("[repair] data repair failed:", error instanceof Error ? error.message : String(error));
    }
    if (bootValuationOk && repairsDone) {
      const { runCorrectedDataRealignmentOnce } = await import("./price-realignment");
      const correctedData = await runCorrectedDataRealignmentOnce();
      if (correctedData.status === "done") {
        console.log("[realign] corrected-data completed", JSON.stringify({
          realigned: correctedData.realigned,
          up: correctedData.up,
          down: correctedData.down,
          skippedHumanHeld: correctedData.skippedHumanHeld ?? [],
        }));
      }
    } else if (bootValuationOk) {
      console.warn("[realign] corrected-data deferred until transfer and match-log repairs finish");
    }
    if (bootValuationOk) {
      try {
        await publishDailyValuations();
        const { runInjuryFeeRealignmentOnce, runTightenedInjuryRealignmentOnce, runFeeWeightRealignmentOnce, runCuratedFeesRealignmentOnce, runCuratedFeesSecondRealignmentOnce, runCuratedFeesThirdRealignmentOnce, runPartialRightsRealignmentOnce, runYoungFeeRealignmentOnce } = await import("./price-realignment");
        const injuryFee = await runInjuryFeeRealignmentOnce();
        const tightened = await runTightenedInjuryRealignmentOnce();
        const feeWeight = await runFeeWeightRealignmentOnce();
        const youngFee = await runYoungFeeRealignmentOnce();
        if (youngFee.status === "done") {
          console.log("[realign] young-fee-veteran completed", JSON.stringify({
            realigned: youngFee.realigned,
            up: youngFee.up,
            down: youngFee.down,
            skippedHumanHeld: youngFee.skippedHumanHeld ?? [],
          }));
        }
        const partialRights = await runPartialRightsRealignmentOnce();
        if (partialRights.status === "done") {
          console.log("[realign] partial-rights completed", JSON.stringify({
            realigned: partialRights.realigned,
            up: partialRights.up,
            down: partialRights.down,
            skippedHumanHeld: partialRights.skippedHumanHeld ?? [],
          }));
        }
        const curated3 = await runCuratedFeesThirdRealignmentOnce();
        if (curated3.status === "done") {
          console.log("[realign] curated-fees-3 completed", JSON.stringify({
            realigned: curated3.realigned,
            up: curated3.up,
            down: curated3.down,
            skippedHumanHeld: curated3.skippedHumanHeld ?? [],
          }));
        }
        const curated2 = await runCuratedFeesSecondRealignmentOnce();
        if (curated2.status === "done") {
          console.log("[realign] curated-fees-2 completed", JSON.stringify({
            realigned: curated2.realigned,
            up: curated2.up,
            down: curated2.down,
            skippedHumanHeld: curated2.skippedHumanHeld ?? [],
          }));
        }
        const curated = await runCuratedFeesRealignmentOnce();
        if (curated.status === "done") {
          console.log("[realign] curated-fees completed", JSON.stringify({
            realigned: curated.realigned,
            up: curated.up,
            down: curated.down,
            skippedHumanHeld: curated.skippedHumanHeld ?? [],
          }));
        }
        if (feeWeight.status === "done") {
          console.log("[realign] fee-weight completed", JSON.stringify({
            realigned: feeWeight.realigned,
            up: feeWeight.up,
            down: feeWeight.down,
            skippedHumanHeld: feeWeight.skippedHumanHeld ?? [],
          }));
        }
        if (tightened.status === "done") {
          console.log("[realign] injury-tightened completed", JSON.stringify({
            realigned: tightened.realigned,
            up: tightened.up,
            down: tightened.down,
            skippedHumanHeld: tightened.skippedHumanHeld ?? [],
          }));
        }
        if (injuryFee.status === "done") {
          console.log("[realign] injury-fee completed", JSON.stringify({
            realigned: injuryFee.realigned,
            up: injuryFee.up,
            down: injuryFee.down,
            skippedHumanHeld: injuryFee.skippedHumanHeld ?? [],
          }));
        }
      } catch (error) {
        console.warn("[realign] injury-fee failed:", error instanceof Error ? error.message : String(error));
      }
    }
    if (bootValuationOk) {
      const damped = await runDampedTargetRealignmentOnce();
      if (damped.status === "done") {
        console.log("[realign] damped-targets completed", JSON.stringify({
          realigned: damped.realigned,
          up: damped.up,
          down: damped.down,
          skippedHumanHeld: damped.skippedHumanHeld ?? [],
        }));
      } else if (damped.status === "skipped-lock") {
        console.warn("[realign] damped-targets skipped; will retry on next boot");
      }
    } else {
      console.warn("[realign] damped-targets deferred until valuations succeed");
    }
    if (realignment.status === "done") {
      console.log("[realign] completed", JSON.stringify({
        realigned: realignment.realigned,
        up: realignment.up,
        down: realignment.down,
        skippedHumanHeld: realignment.skippedHumanHeld?.length ?? 0,
      }));
    } else if (realignment.status === "skipped-lock") {
      console.warn("[realign] skipped: background lock busy; will retry on next boot");
    }
  } catch (error) {
    console.error(
      "[realign] failed: " + (error instanceof Error ? error.message : "unknown error"),
    );
  }
  await armNextWake();
  // Keep the first post-deploy page reads off the boot maintenance queue.
  setTimeout(() => {
    void withBackgroundJob("boot-maintenance", async () => {
      await runCareerMaintenance("boot");
      await runCompetitionMaintenance("boot");
      try {
        await runLeagueCalibrationAfterDailySync(extraLeaguesEnabled());
      } catch (error) {
        console.warn(
          `[calibration] failed (boot): ${error instanceof Error ? error.message : "unknown error"}`,
        );
      }
    });
  }, 2500);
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
    try {
      const progress = await reconstructionProgress();
      if (progress.pending > 0 || progress.fixturesPending > 0) {
        wakeAt = Math.min(wakeAt, Date.now() + 2 * 60 * 1000);
      }
    } catch {
      // Reconstruction tables may not exist until migrations finish.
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
  await withBackgroundJob("wake-maintenance", async () => {
    await runCareerMaintenance("wake");
    await runCompetitionMaintenance("wake");
    try {
      await runLeagueCalibrationAfterDailySync(extraLeaguesEnabled());
    } catch (error) {
      console.warn(
        `[calibration] failed (wake): ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
  });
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
      const { startCareerBackfillDrain } = await import("./career-backfill");
      const { runOutsideBackgroundJob } = await import("./job-lock");
      runOutsideBackgroundJob(() => startCareerBackfillDrain(reason));
    }
  } catch (error) {
    console.warn(
      `[career] backfill failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
  if (await yieldIfHeapHigh(`career:${reason}`)) return;
  try {
    const progress = await reconstructionProgress();
    if (progress.pending > 0 || progress.total === 0 || progress.fixturesPending > 0) {
      console.log(
        `[reconstruction] starting drain (${reason}): players=${progress.pending}/${progress.total}, fixtures=${progress.fixturesPending}`,
      );
      const { startPriceReconstructionDrain } = await import("./price-reconstruction-backfill");
      const { runOutsideBackgroundJob } = await import("./job-lock");
      runOutsideBackgroundJob(() => startPriceReconstructionDrain(reason));
    }
  } catch (error) {
    console.warn(
      `[reconstruction] drain failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
}

export async function runRefresh(reason: string): Promise<void> {
  const current = state();
  if (current.running) return current.running;
  current.running = (async () => {
    const job = await withBackgroundJob(`refresh:${reason}`, async () => {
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
      const fullSync = !valuationsOnly;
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
      if (fullSync && !newsFailed && !footballFailed) {
        try {
          await runLeagueCalibrationAfterDailySync(extraLeaguesEnabled());
        } catch (error) {
          console.warn(
            `[calibration] failed after daily sync: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      }
      await runCareerMaintenance(`refresh:${reason}`);
      await runCompetitionMaintenance(`refresh:${reason}`);
      console.log(`[refresh] done (${reason})`);
    });
    if (!job.ran) {
      console.log("[refresh] another process holds the background lock");
      scheduleRetry(2 * 60 * 1000);
    }
  })().finally(() => {
    current.running = null;
  });
  return current.running;
}
