import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";

type QueryResult<T> = { rows: T[] };

export type Queryable = {
  query: <T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<QueryResult<T>>;
};

const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<PGlite>;
};

function assertDatabaseReady() {
  const building =
    process.env.npm_lifecycle_event === "build" ||
    process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !building && databaseUrl === "") {
    throw new Error("DATABASE_URL is not set");
  }
}

function poolConfig() {
  const config: { connectionString: string; max: number; ssl?: { rejectUnauthorized: boolean } } = {
    connectionString: databaseUrl,
    max: 10,
  };
  try {
    const parsed = new URL(databaseUrl);
    if (
      parsed.searchParams.get("sslmode") === "require" ||
      parsed.hostname.endsWith(".render.com")
    ) {
      config.ssl = { rejectUnauthorized: false };
    }
  } catch {
    // Keep the raw connection string if it is not a URL.
  }
  return config;
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = await getQueryable();
  return (await client.query<T>(text, params)).rows;
}

export async function withTransaction<T>(
  fn: (tx: Queryable) => Promise<T>,
): Promise<T> {
  assertDatabaseReady();
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool(poolConfig());
    const client = await cache.dbPool.connect();
    try {
      await client.query("begin");
      const result = await fn({
        query: async <R>(text: string, params: unknown[] = []) => {
          const out = await client.query(text, params);
          return { rows: out.rows as R[] };
        },
      });
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  const db = await startLocalCached();
  return db.transaction(async (tx) =>
    fn({
      query: async <R>(text: string, params: unknown[] = []) => {
        const out = await tx.query<R>(text, params);
        return { rows: out.rows };
      },
    }),
  );
}

async function getQueryable(): Promise<Queryable> {
  assertDatabaseReady();
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool(poolConfig());
    return {
      query: async <T>(text: string, params: unknown[] = []) => {
        const out = await cache.dbPool!.query(text, params);
        return { rows: out.rows as T[] };
      },
    };
  }
  const db = await startLocalCached();
  return {
    query: async <T>(text: string, params: unknown[] = []) => {
      const out = await db.query<T>(text, params);
      return { rows: out.rows };
    },
  };
}

async function startLocalCached(): Promise<PGlite> {
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

async function startLocal(): Promise<PGlite> {
  const db = new PGlite(
    process.env.PGLITE_MEMORY === "1" || process.env.NODE_ENV === "production"
      ? undefined
      : ".pglite",
  );
  try {
    await db.exec(
      "create table if not exists schema_migrations (name text primary key)",
    );
    const done = new Set(
      (await db.query<{ name: string }>("select name from schema_migrations"))
        .rows.map((r) => r.name),
    );
    const files = (await readdir("migrations").catch(() => []))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = await readFile(`migrations/${file}`, "utf8");
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query("insert into schema_migrations (name) values ($1)", [
          file,
        ]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}

export async function withAdvisoryLock(
  lockId: number,
  fn: () => Promise<void>,
): Promise<boolean> {
  assertDatabaseReady();
  if (databaseUrl === "") {
    await fn();
    return true;
  }
  cache.dbPool ??= new pg.Pool(poolConfig());
  const client = await cache.dbPool.connect();
  let locked = false;
  let broken = false;
  const onError = () => {
    broken = true;
  };
  client.on("error", onError);
  try {
    const result = await client.query<{ locked: boolean }>(
      "select pg_try_advisory_lock($1) as locked",
      [lockId],
    );
    locked = result.rows[0]?.locked === true;
    if (!locked) return false;
    await fn();
    return true;
  } finally {
    if (locked && !broken) {
      try {
        await client.query("select pg_advisory_unlock($1)", [lockId]);
      } catch {
        broken = true;
      }
    }
    client.removeListener("error", onError);
    client.release(broken);
  }
}

export async function withRefreshLock(fn: () => Promise<void>): Promise<boolean> {
  return withAdvisoryLock(7272742, fn);
}

export function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value ?? 0);
}
