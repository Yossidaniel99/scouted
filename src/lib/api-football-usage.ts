import { sql } from "./db";

export const API_FOOTBALL_DAILY_CAP = 100;
export const API_FOOTBALL_RESERVE = 10;
const USABLE_LIMIT = API_FOOTBALL_DAILY_CAP - API_FOOTBALL_RESERVE;

let headerRemaining: number | null = null;
let headerDate = "";

function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function noteApiFootballHeaders(headers: Headers): void {
  const raw = headers.get("x-ratelimit-requests-remaining");
  if (raw == null || raw.trim() === "") return;
  const remaining = Number(raw);
  if (Number.isFinite(remaining)) {
    headerRemaining = remaining;
    headerDate = utcDate();
  }
}

function providerRemaining(): number | null {
  return headerDate === utcDate() ? headerRemaining : null;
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
    return API_FOOTBALL_DAILY_CAP;
  }
}

export async function remainingApiFootballBudget(): Promise<number> {
  const used = await apiFootballRequestsToday();
  const localRemaining = Math.max(0, USABLE_LIMIT - used);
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
    [utcDate(), USABLE_LIMIT],
  );
  if (!rows[0]) throw new Error("API-Football daily request cap reached");
  return Number(rows[0].request_count);
}
