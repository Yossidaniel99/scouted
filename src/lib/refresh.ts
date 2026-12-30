import { refreshFootballFeed } from "./football";
import { refreshNewsFeed } from "./news";
import { mostRecentSlot, nextSlot } from "./schedule";
import { readSnapshot } from "./snapshots";
import {
  markRefreshAttempt,
  markRefreshSuccess,
  nextTrackedPostMatchAt,
  readRefreshState,
} from "./refresh-state";

type RefreshDecision = {
  needed: boolean;
  reason: string;
};

type RefreshLoopState = {
  started: boolean;
  running: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
};

const globalState = globalThis as unknown as { scoutedRefresh?: RefreshLoopState };

function state(): RefreshLoopState {
  globalState.scoutedRefresh ??= {
    started: false,
    running: null,
    timer: null,
  };
  return globalState.scoutedRefresh;
}

export async function refreshDecision(now = new Date()): Promise<RefreshDecision> {
  const [football, news, refreshState] = await Promise.all([
    readSnapshot("football"),
    readSnapshot("news"),
    readRefreshState(),
  ]);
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

async function bootRefreshLoop(): Promise<void> {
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
  }
  await armNextWake();
}

async function armNextWake(): Promise<void> {
  const current = state();
  if (current.timer) clearTimeout(current.timer);
  const now = new Date();
  const refreshState = await readRefreshState();
  const slotAt = nextSlot(now).getTime();
  const postMatchAt = refreshState.nextPostMatchAt
    ? Date.parse(refreshState.nextPostMatchAt)
    : Number.POSITIVE_INFINITY;
  const wakeAt = Math.min(slotAt, postMatchAt);
  const delay = Math.max(1000, wakeAt - now.getTime());
  current.timer = setTimeout(() => {
    void onWake();
  }, delay);
  current.timer.unref?.();
  console.log(
    `[refresh] next wake in ${Math.round(delay / 1000)}s (${new Date(wakeAt).toISOString()})`,
  );
}

async function onWake(): Promise<void> {
  try {
    const decision = await refreshDecision();
    if (decision.needed) {
      await runRefresh(decision.reason);
    } else {
      console.log(`[refresh] skip wake; ${decision.reason}`);
    }
  } catch (error) {
    console.error(
      `[refresh] wake failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  await armNextWake();
}

export async function runRefresh(reason: string): Promise<void> {
  const current = state();
  if (current.running) return current.running;
  current.running = (async () => {
    console.log(`[refresh] start (${reason})`);
    await markRefreshAttempt(reason).catch((error: unknown) => {
      console.error(
        `[refresh] could not record attempt: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    });
    const results = await Promise.allSettled([
      refreshNewsFeed(),
      refreshFootballFeed(),
    ]);
    let wroteSnapshot = false;
    for (const result of results) {
      if (result.status === "rejected") {
        const message =
          result.reason instanceof Error ? result.reason.message : "unknown error";
        console.error(`[refresh] job failed: ${message}`);
      } else {
        wroteSnapshot = true;
      }
    }
    if (wroteSnapshot) {
      const nextPostMatchAt = await nextTrackedPostMatchAt();
      await markRefreshSuccess(reason, nextPostMatchAt);
    }
    console.log(`[refresh] done (${reason})`);
  })().finally(() => {
    current.running = null;
  });
  return current.running;
}
