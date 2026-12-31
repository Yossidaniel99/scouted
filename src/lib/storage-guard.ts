import { asNumber, sql } from "./db";

export const DEFAULT_DB_DISK_LIMIT_BYTES = 1_073_741_824;
export const STORAGE_PAUSE_FRACTION = 0.75;
const HOURLY_MS = 60 * 60 * 1000;

type StorageState = {
  timer: ReturnType<typeof setInterval> | null;
};

const globalState = globalThis as unknown as { scoutedStorage?: StorageState };

function state(): StorageState {
  globalState.scoutedStorage ??= { timer: null };
  return globalState.scoutedStorage;
}

export function dbDiskLimitBytes(): number {
  const raw = Number(process.env.DB_DISK_LIMIT_BYTES ?? DEFAULT_DB_DISK_LIMIT_BYTES);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DB_DISK_LIMIT_BYTES;
}

export type TableSize = {
  table: string;
  bytes: number;
  pretty: string;
};

export type DatabaseStorage = {
  bytes: number;
  pretty: string;
  limitBytes: number;
  pauseBytes: number;
  usedFraction: number;
  paused: boolean;
  largestTables: TableSize[];
};

export async function readDatabaseStorage(): Promise<DatabaseStorage> {
  const limitBytes = dbDiskLimitBytes();
  const pauseBytes = Math.floor(limitBytes * STORAGE_PAUSE_FRACTION);
  const sizeRows = await sql<{ bytes: string | number; pretty: string }>(
    "select pg_database_size(current_database()) as bytes, pg_size_pretty(pg_database_size(current_database())) as pretty",
  ).catch(() => [{ bytes: 0, pretty: "unknown" }]);
  const bytes = asNumber(sizeRows[0]?.bytes ?? 0);
  const tables = await sql<{ table: string; bytes: string | number; pretty: string }>(
    `select c.relname as table,
            pg_total_relation_size(c.oid) as bytes,
            pg_size_pretty(pg_total_relation_size(c.oid)) as pretty
     from pg_class c
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
     order by pg_total_relation_size(c.oid) desc
     limit 12`,
  ).catch(() => []);
  return {
    bytes,
    pretty: sizeRows[0]?.pretty ?? "unknown",
    limitBytes,
    pauseBytes,
    usedFraction: limitBytes > 0 ? bytes / limitBytes : 0,
    paused: bytes >= pauseBytes && bytes > 0,
    largestTables: tables.map((row) => ({
      table: row.table,
      bytes: asNumber(row.bytes),
      pretty: row.pretty,
    })),
  };
}

export async function bulkWritesPaused(): Promise<boolean> {
  const storage = await readDatabaseStorage();
  if (storage.paused) {
    console.warn(
      `[storage] bulk writes paused: db=${storage.pretty} (${storage.bytes} bytes) >= 75% of ${storage.limitBytes}`,
    );
  }
  return storage.paused;
}

export async function logDatabaseStorage(scope: string): Promise<DatabaseStorage> {
  const storage = await readDatabaseStorage();
  const top = storage.largestTables
    .slice(0, 5)
    .map((row) => `${row.table}=${row.pretty}`)
    .join(" ");
  console.log(
    `[storage] ${scope} db=${storage.pretty} (${storage.bytes} bytes) limit=${storage.limitBytes} paused=${storage.paused}${top ? ` ${top}` : ""}`,
  );
  return storage;
}

export function ensureStorageLogger(): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "test" || process.env.PGLITE_MEMORY === "1") return;
  const current = state();
  if (current.timer) return;
  void logDatabaseStorage("boot");
  current.timer = setInterval(() => {
    void logDatabaseStorage("hourly");
  }, HOURLY_MS);
  current.timer.unref?.();
}
