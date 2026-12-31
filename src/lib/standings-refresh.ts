type RefreshState = {
  timer: ReturnType<typeof setTimeout> | null;
  running: Promise<void> | null;
  queuedReason: string | null;
};

const globalState = globalThis as unknown as { scoutedStandingsRefresh?: RefreshState };

function state(): RefreshState {
  globalState.scoutedStandingsRefresh ??= {
    timer: null,
    running: null,
    queuedReason: null,
  };
  return globalState.scoutedStandingsRefresh;
}

export async function refreshStandingsNow(reason: string): Promise<void> {
  const { withBackgroundJob } = await import("./job-lock");
  await withBackgroundJob(`standings:${reason}`, async () => {
    const started = Date.now();
    try {
      const { ensureCompetitionState } = await import("./seasons");
      await ensureCompetitionState();
      console.log(`[standings] refreshed (${reason}) in ${Date.now() - started}ms`);
    } catch (error) {
      console.error(
        `[standings] refresh failed (${reason}) after ${Date.now() - started}ms: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
      throw error;
    }
  });
}

/** Queue a background standings rebuild. Never awaited on GET request paths. */
export function scheduleStandingsRefresh(reason: string): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "test" || process.env.PGLITE_MEMORY === "1") return;
  const current = state();
  current.queuedReason = reason;
  if (current.timer || current.running) return;
  current.timer = setTimeout(() => {
    current.timer = null;
    const nextReason = current.queuedReason ?? reason;
    current.queuedReason = null;
    current.running = refreshStandingsNow(nextReason)
      .catch(() => undefined)
      .finally(() => {
        current.running = null;
        if (current.queuedReason) scheduleStandingsRefresh(current.queuedReason);
      });
  }, 400);
  current.timer.unref?.();
}
