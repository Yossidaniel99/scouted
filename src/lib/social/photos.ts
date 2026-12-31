import { createHash } from "node:crypto";
import { sql } from "../db";
import {
  API_FOOTBALL_PLACEHOLDER_SHA256,
  isPlaceholderPhotoUrl,
  normalizeMediaUrl,
} from "../player-media";

const cache = new Map<string, { real: boolean; expires: number }>();
const MAX_CACHE = 200;

export function isRealPhotoBuffer(buffer: Buffer): boolean {
  if (buffer.byteLength === 0) return false;
  if (buffer.byteLength > 12_000) return true;
  return createHash("sha256").update(buffer).digest("hex") !== API_FOOTBALL_PLACEHOLDER_SHA256;
}

async function checkPhoto(url: string | null): Promise<boolean> {
  const normalized = normalizeMediaUrl(url);
  if (!normalized || isPlaceholderPhotoUrl(normalized)) return false;
  if (process.env.NODE_ENV === "test") return true;
  const cached = cache.get(normalized);
  if (cached && cached.expires > Date.now()) return cached.real;
  let real = false;
  try {
    const response = await fetch(normalized, { signal: AbortSignal.timeout(2500) });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > 400_000) throw new Error("image too large");
    const buffer = Buffer.from(await response.arrayBuffer());
    real = buffer.byteLength <= 400_000 && isRealPhotoBuffer(buffer);
  } catch (error) {
    console.warn("[social] photo check failed: " + (error instanceof Error ? error.message : String(error)));
  }
  if (cache.size >= MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(normalized, { real, expires: Date.now() + (real ? 6 * 3600_000 : 30 * 60_000) });
  return real;
}

/** Keep the original order, but choose the first player with a real photo when one exists. */
export async function preferPlayerWithPhoto<T>(
  items: readonly T[],
  idOf: (item: T) => string,
): Promise<T | null> {
  if (items.length === 0) return null;
  const pool = items.slice(0, 10);
  let rows: { id: string; photo_url: string | null }[];
  try {
    rows = await sql<{ id: string; photo_url: string | null }>(
      "select id, photo_url from players where id = any($1::text[])",
      [pool.map(idOf)],
    );
  } catch (error) {
    console.error("[social] loading player photos failed: " + (error instanceof Error ? error.message : String(error)));
    return pool[0]!;
  }
  const urls = new Map(rows.map((row) => [row.id, row.photo_url]));
  for (let i = 0; i < pool.length; i += 3) {
    const batch = pool.slice(i, i + 3);
    const results = await Promise.all(batch.map((item) => checkPhoto(urls.get(idOf(item)) ?? null)));
    const found = results.findIndex(Boolean);
    if (found >= 0) return batch[found]!;
  }
  return pool[0]!;
}
