import { sql } from "./db";
import { sleep } from "./pool";

// Daily cap comes from API_FOOTBALL_DAILY_CAP. Default stays conservative if unset.
export const DEFAULT_API_FOOTBALL_DAILY_CAP = 7000;
export const API_FOOTBALL_RESERVE = 200;
const DEFAULT_PER_MINUTE_LIMIT = 300;

export function apiFootballDailyCap(): number {
  const raw = process.env.API_FOOTBALL_DAILY_CAP?.trim();
  const parsed = raw ? Number(raw) : Number.NaN;
  if (Number.isFinite(parsed) && parsed >= 1) return Math.floor(parsed);
  return DEFAULT_API_FOOTBALL_DAILY_CAP;
}

function usableLimit(): number {
  const cap = apiFootballDailyCap();
  const reserve = Math.min(API_FOOTBALL_RESERVE, Math.floor(cap / 2));
  return Math.max(1, cap - reserve);
}

let headerRemaining: number | null = null;
let headerLimit: number | null = null;
let headerDate = "";
let minuteLimit: number | null = null;
let minuteRemaining: number | null = null;
let minuteNotedAt = 0;
let lastPacedCallAt = 0;
let paceGate: Promise<void> = Promise.resolve();

function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function readHeaderNumber(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw == null || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function noteApiFootballHeaders(headers: Headers): void {
  const remaining = readHeaderNumber(headers, "x-ratelimit-requests-remaining");
  const limit = readHeaderNumber(headers, "x-ratelimit-requests-limit");
  if (remaining != null) {
    headerRemaining = remaining;
    headerDate = utcDate();
  }
  if (limit != null && limit > 0) headerLimit = limit;
  const nextMinuteLimit = readHeaderNumber(headers, "x-ratelimit-limit");
  const nextMinuteRemaining = readHeaderNumber(headers, "x-ratelimit-remaining");
  if (nextMinuteLimit != null && nextMinuteLimit > 0) minuteLimit = nextMinuteLimit;
  if (nextMinuteRemaining != null) {
    minuteRemaining = nextMinuteRemaining;
    minuteNotedAt = Date.now();
  }
}

/** Gap that leaves about 30% of the per-minute plan for scheduled refreshes. */
export function apiFootballMinGapMs(perMinuteLimit = minuteLimit ?? DEFAULT_PER_MINUTE_LIMIT): number {
  const usable = Math.max(1, Math.floor(Math.max(1, perMinuteLimit) * 0.7));
  return Math.max(180, Math.ceil(60_000 / usable));
}

export async function waitForApiFootballSlot(): Promise<void> {
  const previous = paceGate;
  let release: () => void = () => undefined;
  paceGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    if (minuteRemaining === 0 && Date.now() - minuteNotedAt < 60_000) {
      const wait = 60_000 - (Date.now() - minuteNotedAt) + 250;
      if (wait > 0) await sleep(wait);
      minuteRemaining = null;
    }
    const gap = apiFootballMinGapMs();
    const wait = gap - (Date.now() - lastPacedCallAt);
    if (wait > 0) await sleep(wait);
    lastPacedCallAt = Date.now();
    if (minuteRemaining != null && minuteRemaining > 0) minuteRemaining -= 1;
  } finally {
    release();
  }
}

function providerRemaining(): number | null {
  return headerDate === utcDate() ? headerRemaining : null;
}

export function providerApiFootballUsage(): {
  limit: number | null;
  remaining: number | null;
  used: number | null;
} {
  if (headerDate !== utcDate()) {
    return { limit: headerLimit, remaining: null, used: null };
  }
  const used =
    headerLimit != null && headerRemaining != null
      ? Math.max(0, headerLimit - headerRemaining)
      : null;
  return { limit: headerLimit, remaining: headerRemaining, used };
}

/** Raise the stored daily count when the provider reports more usage than we recorded. */
export async function reconcileApiFootballUsageFromHeaders(headers: Headers): Promise<void> {
  noteApiFootballHeaders(headers);
  const usage = providerApiFootballUsage();
  if (usage.used == null || usage.used <= 0) return;
  try {
    await sql(
      `insert into api_football_usage (usage_date, request_count, updated_at)
         values ($1::date, $2, now())
         on conflict (usage_date) do update
         set request_count = greatest(api_football_usage.request_count, excluded.request_count),
             updated_at = now()`,
      [utcDate(), usage.used],
    );
  } catch {
    // Usage table may be unavailable during boot migrations.
  }
}

export async function apiFootballRequestsToday(): Promise<number> {
  try {
    const rows = await sql<{ request_count: number | string }>(
      "select request_count from api_football_usage where usage_date = $1::date limit 1",
      [utcDate()],
    );
    return Number(rows[0]?.request_count ?? 0);
  } catch {
    // Fail closed if the quota cannot be read.
    return apiFootballDailyCap();
  }
}

export async function remainingApiFootballBudget(): Promise<number> {
  const used = await apiFootballRequestsToday();
  const localRemaining = Math.max(0, usableLimit() - used);
  const provider = providerRemaining();
  if (provider == null) return localRemaining;
  return Math.max(0, Math.min(localRemaining, provider - API_FOOTBALL_RESERVE));
}

export async function canSpendApiFootball(count = 1): Promise<boolean> {
  return (await remainingApiFootballBudget()) >= count;
}

export async function recordApiFootballRequest(): Promise<number> {
  const provider = providerRemaining();
  if (provider != null && provider - API_FOOTBALL_RESERVE < 1) {
    throw new Error("API-Football daily request cap reached");
  }
  if (provider != null) headerRemaining = provider - 1;
  const rows = await sql<{ request_count: number | string }>(
    `insert into api_football_usage (usage_date, request_count, updated_at)
       values ($1::date, 1, now())
       on conflict (usage_date) do update
       set request_count = api_football_usage.request_count + 1,
           updated_at = now()
       where api_football_usage.request_count < $2
       returning request_count`,
    [utcDate(), usableLimit()],
  );
  if (!rows[0]) throw new Error("API-Football daily request cap reached");
  return Number(rows[0].request_count);
}
