import { asNumber, sql } from "./db";
import { addUtcDays } from "./price-reconstruction";

/** Monday-start week key, matching Postgres date_trunc('week', date). */
export function weekStartUtc(iso: string): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  const day = cursor.getUTCDay() || 7;
  cursor.setUTCDate(cursor.getUTCDate() - day + 1);
  return cursor.toISOString().slice(0, 10);
}

export const RECONSTRUCTION_DAILY_DAYS = 35;
export const RECONSTRUCTION_DELETE_BATCH = 5000;

export type DatedPrice = { date: string };

/** Keep the last 35 days daily, plus the last stored day of each older ISO week. */
export function slimReconstructionSeries<T extends DatedPrice>(points: readonly T[]): T[] {
  if (points.length === 0) return [];
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted[sorted.length - 1]!;
  const cutoff = addUtcDays(last.date, -RECONSTRUCTION_DAILY_DAYS);
  const keep = new Map<string, T>();
  for (const point of sorted) {
    if (point.date >= cutoff) keep.set(point.date, point);
  }
  const weeklyLast = new Map<string, T>();
  for (const point of sorted) {
    if (point.date < cutoff) weeklyLast.set(weekStartUtc(point.date), point);
  }
  for (const point of weeklyLast.values()) keep.set(point.date, point);
  keep.set(last.date, last);
  return [...keep.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const DELETE_BATCH_SQL = `
with ranked as (
  select
    player_id,
    price_date,
    max(price_date) over (partition by player_id) as last_date,
    max(price_date) over (
      partition by player_id, date_trunc('week', price_date::timestamp)
    ) as week_last
  from price_reconstruction
),
doomed as (
  select player_id, price_date
  from ranked
  where price_date < (last_date - $1::int)
    and price_date <> week_last
    and price_date <> last_date
  limit $2
)
delete from price_reconstruction p
using doomed d
where p.player_id = d.player_id
  and p.price_date = d.price_date
`;

/**
 * Delete redundant daily reconstruction rows in small committed batches so WAL
 * stays bounded. Safe to rerun.
 */
export async function shrinkStoredReconstruction(
  batchSize = RECONSTRUCTION_DELETE_BATCH,
): Promise<number> {
  let deleted = 0;
  for (;;) {
    const rows = await sql<{ player_id: string }>(
      `${DELETE_BATCH_SQL} returning p.player_id`,
      [RECONSTRUCTION_DAILY_DAYS, batchSize],
    );
    deleted += rows.length;
    if (rows.length < batchSize) break;
  }
  return deleted;
}

export async function vacuumReconstructionStorage(): Promise<void> {
  // VACUUM cannot run inside a transaction. Autovacuum will also reclaim space
  // after the batched deletes; this just speeds that up. Not VACUUM FULL.
  await sql("vacuum (analyze) price_reconstruction").catch((error: unknown) => {
    console.warn(
      "[storage] vacuum price_reconstruction skipped:",
      error instanceof Error ? error.message : "unknown error",
    );
  });
  await sql("vacuum (analyze) price_history").catch(() => undefined);
}

export async function reconstructionRowCount(): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from price_reconstruction",
  ).catch(() => [{ cnt: 0 }]);
  return asNumber(rows[0]?.cnt ?? 0);
}
