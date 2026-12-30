import { sql } from "./db";

export type SnapshotRow<T> = {
  payload: T;
  fetchedAt: string;
};

function toIso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export async function readSnapshot<T>(key: string): Promise<SnapshotRow<T> | null> {
  try {
    const rows = await sql<{ payload: T; fetched_at: string | Date }>(
      "select payload, fetched_at from live_snapshots where snapshot_key = $1 limit 1",
      [key],
    );
    const row = rows[0];
    if (!row) return null;
    return { payload: row.payload, fetchedAt: toIso(row.fetched_at) };
  } catch (error) {
    console.error(
      `[snapshots] read ${key} failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return null;
  }
}

export async function writeSnapshot<T>(key: string, payload: T): Promise<string> {
  const fetchedAt = new Date().toISOString();
  await sql(
    `insert into live_snapshots (snapshot_key, payload, fetched_at)
       values ($1, $2::jsonb, now())
       on conflict (snapshot_key) do update
       set payload = excluded.payload, fetched_at = now()`,
    [key, JSON.stringify(payload)],
  );
  return fetchedAt;
}
