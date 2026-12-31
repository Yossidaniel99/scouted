const HEAP_ABORT_MB = Number(process.env.HEAP_ABORT_MB ?? 320);
const PERIODIC_MS = 60_000;

type MemoryState = {
  timer: ReturnType<typeof setInterval> | null;
};

const globalState = globalThis as unknown as { scoutedMemory?: MemoryState };

function state(): MemoryState {
  globalState.scoutedMemory ??= { timer: null };
  return globalState.scoutedMemory;
}

export function memorySnapshot(): {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  externalMb: number;
} {
  const mem = process.memoryUsage();
  const toMb = (bytes: number) => Math.round(bytes / 1024 / 1024);
  return {
    rssMb: toMb(mem.rss),
    heapUsedMb: toMb(mem.heapUsed),
    heapTotalMb: toMb(mem.heapTotal),
    externalMb: toMb(mem.external),
  };
}

export function logMemory(scope: string): void {
  if (process.env.NODE_ENV === "test" || process.env.PGLITE_MEMORY === "1") return;
  const snap = memorySnapshot();
  console.log(
    `[memory] ${scope} rss=${snap.rssMb}MB heap=${snap.heapUsedMb}/${snap.heapTotalMb}MB ext=${snap.externalMb}MB`,
  );
}

export function heapOverThreshold(limitMb = HEAP_ABORT_MB): boolean {
  return memorySnapshot().heapUsedMb >= limitMb;
}

/** Yield so HTTP can run, then abort the job if the heap is still too high. */
export async function yieldIfHeapHigh(scope: string): Promise<boolean> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  if (!heapOverThreshold()) return false;
  logMemory(`${scope} heap-guard`);
  if (typeof global.gc === "function") {
    try {
      global.gc();
    } catch {
      // gc is optional.
    }
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  if (!heapOverThreshold()) return false;
  console.warn(
    `[memory] ${scope} aborted: heap ${memorySnapshot().heapUsedMb}MB >= ${HEAP_ABORT_MB}MB`,
  );
  return true;
}

export function ensureMemoryLogger(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "test" || process.env.PGLITE_MEMORY === "1") return;
  const current = state();
  if (current.timer) return;
  logMemory("boot");
  current.timer = setInterval(() => {
    logMemory("periodic");
  }, PERIODIC_MS);
  current.timer.unref?.();
}
