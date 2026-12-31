type CacheEntry<T> = { expiresAt: number; value: T };

const store = new Map<string, CacheEntry<unknown>>();

export const MARKET_CACHE_TTL_MS = 20_000;

export function readMarketCache<T>(key: string, now = Date.now()): T | null {
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= now) {
    store.delete(key);
    return null;
  }
  return hit.value as T;
}

export function writeMarketCache<T>(key: string, value: T, ttlMs = MARKET_CACHE_TTL_MS, now = Date.now()): T {
  store.set(key, { value, expiresAt: now + ttlMs });
  return value;
}

export function invalidateMarketCache(): void {
  store.clear();
}
