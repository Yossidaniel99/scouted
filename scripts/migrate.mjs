import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const url = process.env.DATABASE_URL?.trim() ?? "";
const files = (await readdir("migrations").catch(() => []))
  .filter((f) => f.endsWith(".sql"))
  .sort();
if (url === "" || files.length === 0) {
  console.log("migrate: nothing to do");
  process.exit(0);
}
const connectionString = process.env.DATABASE_URL_UNPOOLED?.trim() || url;
const client = new pg.Client(clientConfig(connectionString));
await client.connect();
try {
  await client.query("set lock_timeout = '60s'");
  await client.query("select pg_advisory_lock(7272741)");
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set(
    (await client.query("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const pending = files.filter((f) => !done.has(f));
  if (pending.length === 0) {
    console.log("migrate: up to date");
  }
  for (const file of pending) {
    await client.query("begin");
    try {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`migrate: applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
  await shrinkReconstructionHistory(client);
} finally {
  await client.end();
}

async function shrinkReconstructionHistory(client) {
  const exists = await client.query(
    "select 1 from information_schema.tables where table_name = 'price_reconstruction'",
  );
  if (exists.rowCount === 0) return;
  let deleted = 0;
  for (;;) {
    const result = await client.query(
      `with ranked as (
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
         where price_date < (last_date - 35)
           and price_date <> week_last
           and price_date <> last_date
         limit 5000
       )
       delete from price_reconstruction p
       using doomed d
       where p.player_id = d.player_id
         and p.price_date = d.price_date`,
    );
    deleted += result.rowCount ?? 0;
    if ((result.rowCount ?? 0) < 5000) break;
  }
  if (deleted > 0) {
    console.log(`migrate: slimmed ${deleted} daily reconstruction rows`);
  }
  try {
    await client.query("vacuum (analyze) price_reconstruction");
    await client.query("vacuum (analyze) price_history");
  } catch (error) {
    console.warn(
      "migrate: vacuum skipped; autovacuum will reclaim space:",
      error instanceof Error ? error.message : error,
    );
  }
}

function clientConfig(connectionString) {
  const config = { connectionString };
  try {
    const parsed = new URL(connectionString);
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
