import { AsyncLocalStorage } from "node:async_hooks";
import { withAdvisoryLock } from "./db";
import { logMemory, yieldIfHeapHigh } from "./memory";

/** Shared by refresh, drains, recommendations, standings and bots. */
export const BACKGROUND_JOB_LOCK = 7272750;

const held = new AsyncLocalStorage<boolean>();

type MutexState = {
  tail: Promise<void>;
  active: string | null;
  queue: string[];
};

const globalState = globalThis as unknown as { scoutedJobMutex?: MutexState };

function mutex(): MutexState {
  globalState.scoutedJobMutex ??= { tail: Promise.resolve(), active: null, queue: [] };
  return globalState.scoutedJobMutex;
}

export function backgroundJobState(): { active: string | null; queued: string[] } {
  const current = mutex();
  return { active: current.active, queued: [...current.queue] };
}

async function acquireMutex(name: string): Promise<() => void> {
  const current = mutex();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const previous = current.tail;
  current.tail = previous.then(() => next, () => next);
  current.queue.push(name);
  await previous;
  current.queue = current.queue.filter((item) => item !== name);
  current.active = name;
  return () => {
    if (current.active === name) current.active = null;
    release();
  };
}

/**
 * Serialize background jobs in-process and across processes.
 * Nested calls on the same async chain reuse the outer lock.
 */
export async function withBackgroundJob<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<{ ran: boolean; value?: T }> {
  if (held.getStore()) {
    return { ran: true, value: await fn() };
  }

  const releaseMutex = await acquireMutex(name);
  try {
    if (await yieldIfHeapHigh(name)) return { ran: false };
    const quiet = name === "reconstruction-slim";
    if (!quiet) logMemory(`${name} start`);
    const started = Date.now();
    let result: T | undefined;
    const acquired = await withAdvisoryLock(BACKGROUND_JOB_LOCK, async () => {
      result = await held.run(true, fn);
    });
    if (!acquired) {
      console.log(`[job] ${name} skipped: another process holds the background lock`);
      return { ran: false };
    }
    if (!quiet) {
      console.log(`[job] ${name} done in ${Date.now() - started}ms`);
      logMemory(`${name} end`);
    }
    return { ran: true, value: result };
  } finally {
    releaseMutex();
  }
}

/** Launch a detached job without inheriting the caller's reentrant lock. */
export function runOutsideBackgroundJob<T>(fn: () => T): T {
  return held.exit(fn);
}

/** Test helper: run two named jobs and report whether they overlapped. */
export async function runLockedJobsForTest(
  jobs: Array<{ name: string; work: () => Promise<void> }>,
): Promise<{ overlapped: boolean; order: string[] }> {
  const order: string[] = [];
  let running = 0;
  let overlapped = false;
  await Promise.all(
    jobs.map((job) =>
      withBackgroundJob(job.name, async () => {
        running += 1;
        if (running > 1) overlapped = true;
        order.push(`${job.name}:start`);
        await job.work();
        order.push(`${job.name}:end`);
        running -= 1;
      }),
    ),
  );
  return { overlapped, order };
}
