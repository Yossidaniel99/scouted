import { sql } from "./db";

export type CacheRow<T> = {
  payload: T;
  fetchedAt: string;
};

const memory = new Map<string, CacheRow<unknown>>();

export async function readCache<T>(key: string): Promise<CacheRow<T> | null> {
  const local = memory.get(key);
  if (local) return local as CacheRow<T>;
  try {
    const rows = await sql<{ payload: T; fetched_at: string | Date }>(
      "select payload, fetched_at from football_cache where cache_key = $1 limit 1",
      [key],
    );
    const row = rows[0];
    if (!row) return null;
    const cached = {
      payload: row.payload,
      fetchedAt:
        row.fetched_at instanceof Date
          ? row.fetched_at.toISOString()
          : String(row.fetched_at),
    };
    memory.set(key, cached);
    return cached;
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, payload: T): Promise<string> {
  const fetchedAt = new Date().toISOString();
  memory.set(key, { payload, fetchedAt });
  try {
    await sql(
      `insert into football_cache (cache_key, payload, fetched_at)
       values ($1, $2::jsonb, now())
       on conflict (cache_key) do update
       set payload = excluded.payload, fetched_at = now()`,
      [key, JSON.stringify(payload)],
    );
  } catch {
    // Keep the in-memory copy if the cache table is not ready yet.
  }
  return fetchedAt;
}

export function cacheAgeMs(fetchedAt: string, now = Date.now()): number {
  const then = Date.parse(fetchedAt);
  if (Number.isNaN(then)) return Number.POSITIVE_INFINITY;
  return now - then;
}

export function foldName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
