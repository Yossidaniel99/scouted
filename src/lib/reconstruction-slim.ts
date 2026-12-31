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
export function slimReconstructionSeries<T extends DatedPrice>(
  points: readonly T[],
): T[] {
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
  where player_id = any($2::text[])
),
doomed as (
  select player_id, price_date
  from ranked
  where price_date < (last_date - $1::int)
    and price_date <> week_last
    and price_date <> last_date
)
delete from price_reconstruction p
using doomed d
where p.player_id = d.player_id
  and p.price_date = d.price_date
returning p.player_id
`;

/**
 * Delete redundant daily reconstruction rows after the server has started.
 * Each statement covers a small range of players and commits on its own.
 * Only price_reconstruction rows are deleted.
 */
export async function shrinkStoredReconstruction(
  batchSize = RECONSTRUCTION_DELETE_BATCH,
): Promise<number> {
  const { withBackgroundJob } = await import("./job-lock");
  // A reconstructed player has at most about 366 daily points.
  const playersPerBatch = Math.max(
    1,
    Math.min(25, Math.floor(batchSize / 400)),
  );
  let deleted = 0;
  let cursor: string | null = null;
  let batches = 0;
  for (;;) {
    const ids: { player_id: string }[] = await sql<{ player_id: string }>(
      `with recursive ids as (
         (select p.player_id
          from price_reconstruction p
          where $1::text is null or p.player_id > $1
          order by p.player_id
          limit 1)
         union all
         select n.player_id
         from ids
         cross join lateral (
           select p.player_id
           from price_reconstruction p
           where p.player_id > ids.player_id
           order by p.player_id
           limit 1
         ) n
       )
       select player_id from ids limit $2`,
      [cursor, playersPerBatch],
    );
    if (ids.length === 0) break;
    const players = ids.map((row) => row.player_id);
    cursor = players[players.length - 1]!;
    let ran = false;
    for (let attempt = 0; attempt < 30 && !ran; attempt += 1) {
      const job = await withBackgroundJob("reconstruction-slim", async () => {
        const rows = await sql<{ player_id: string }>(DELETE_BATCH_SQL, [
          RECONSTRUCTION_DAILY_DAYS,
          players,
        ]);
        deleted += rows.length;
      });
      ran = job.ran;
      if (!ran) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (!ran)
      throw new Error(
        "reconstruction slimming could not acquire the background lock",
      );
    batches += 1;
    if (batches % 50 === 0) {
      console.log(
        "[storage] slim progress: batches=" + batches + " deleted=" + deleted,
      );
    }
  }
  console.log(
    "[storage] slim progress: complete batches=" +
      batches +
      " deleted=" +
      deleted,
  );
  return deleted;
}

export async function vacuumReconstructionStorage(): Promise<void> {
  // VACUUM cannot run inside a transaction. Autovacuum will also reclaim space
  // after the batched deletes; this just speeds that up. Not VACUUM FULL.
  await sql("vacuum (analyze) price_reconstruction")
    .then(() => {
      console.log("[storage] vacuum (analyze) price_reconstruction complete");
    })
    .catch((error: unknown) => {
      console.warn(
        "[storage] vacuum price_reconstruction skipped:",
        error instanceof Error ? error.message : "unknown error",
      );
    });
  await sql("vacuum (analyze) price_history")
    .then(() => {
      console.log("[storage] vacuum (analyze) price_history complete");
    })
    .catch(() => undefined);
}

export async function reconstructionRowCount(): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from price_reconstruction",
  ).catch(() => [{ cnt: 0 }]);
  return asNumber(rows[0]?.cnt ?? 0);
}
