import { sql } from "./db";

export const API_FOOTBALL_DAILY_CAP = 100;
export const API_FOOTBALL_RESERVE = 10;

let headerRemaining: number | null = null;

function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function noteApiFootballHeaders(headers: Headers): void {
  const remaining = Number(headers.get("x-ratelimit-requests-remaining"));
  if (Number.isFinite(remaining)) headerRemaining = remaining;
}

export async function apiFootballRequestsToday(): Promise<number> {
  try {
    const rows = await sql<{ request_count: number | string }>(
      "select request_count from api_football_usage where usage_date = $1::date limit 1",
      [utcDate()],
    );
    return Number(rows[0]?.request_count ?? 0);
  } catch {
    return 0;
  }
}

export async function remainingApiFootballBudget(): Promise<number> {
  const used = await apiFootballRequestsToday();
  const localRemaining = Math.max(0, API_FOOTBALL_DAILY_CAP - API_FOOTBALL_RESERVE - used);
  if (headerRemaining == null) return localRemaining;
  return Math.max(0, Math.min(localRemaining, headerRemaining - API_FOOTBALL_RESERVE));
}

export async function canSpendApiFootball(count = 1): Promise<boolean> {
  return (await remainingApiFootballBudget()) >= count;
}

export async function recordApiFootballRequest(): Promise<number> {
  const rows = await sql<{ request_count: number | string }>(
    `insert into api_football_usage (usage_date, request_count, updated_at)
       values ($1::date, 1, now())
       on conflict (usage_date) do update
       set request_count = api_football_usage.request_count + 1,
           updated_at = now()
       returning request_count`,
    [utcDate()],
  );
  return Number(rows[0]?.request_count ?? 0);
}
