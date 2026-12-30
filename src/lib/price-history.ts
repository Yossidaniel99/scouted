import { asNumber, withTransaction, type Queryable } from "./db";
import { PLAYERS, type Player } from "./players";
import type { PriceFactor, PricePoint } from "./market";

type StoredRow = {
  player_id: string;
  price_date: string | Date;
  price: string | number;
  change_pct: string | number;
  factors: PriceFactor[];
};

export type StoredHistory = Map<string, PricePoint[]>;

function dateOnly(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function nextDate(date: string): string {
  const cursor = new Date(`${date}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  return cursor.toISOString().slice(0, 10);
}

async function readStored(db: Queryable): Promise<StoredHistory> {
  const rows = (await db.query<StoredRow>(
    "select player_id, price_date::text as price_date, price, change_pct, factors from price_history order by player_id, price_date",
  )).rows;
  const out: StoredHistory = new Map();
  for (const row of rows) {
    const list = out.get(row.player_id) ?? [];
    list.push({
      date: dateOnly(row.price_date),
      price: asNumber(row.price),
      changePct: asNumber(row.change_pct),
      factors: Array.isArray(row.factors) ? row.factors : [],
    });
    out.set(row.player_id, list);
  }
  return out;
}

async function insertPoints(
  db: Queryable,
  playerId: string,
  points: PricePoint[],
  origin: "backfill" | "daily",
): Promise<void> {
  for (const point of points) {
    await db.query(
      `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
         values ($1, $2::date, $3, $4, $5::jsonb, $6)
         on conflict (player_id, price_date) do nothing`,
      [playerId, point.date, point.price, point.changePct, JSON.stringify(point.factors), origin],
    );
  }
}

/**
 * Persist daily price points. Past days are written once and never updated
 * (insert ... on conflict do nothing). The first run backfills every day from the
 * market epoch through yesterday using the current computation. The backfill runs
 * only when the caller allows it (after a completed refresh), never on a page read. Today is never stored
 * until it is over, so the live price can still reflect refreshes during the day.
 */
export async function storedPriceHistory(
  asOf: string,
  compute: (player: Player) => PricePoint[],
  extend: (player: Player, previous: PricePoint, date: string) => PricePoint,
  allowBackfill = false,
  repairEarlyBackfill = false,
): Promise<StoredHistory | null> {
  try {
    return await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272743)");
      if (allowBackfill && repairEarlyBackfill) {
        const repaired = await tx.query<{ id: number }>(
          "select id from price_history_repair where id = 1",
        );
        if (repaired.rows.length === 0) {
          const daily = await tx.query<{ n: string }>(
            "select count(*)::text as n from price_history where origin = 'daily'",
          );
          if (Number(daily.rows[0]?.n ?? 0) === 0) {
            // The first production backfill ran on boot before the recent-ratings refresh,
            // so it stored prices without those match facts. Replace that backfill once.
            await tx.query("delete from price_history where origin = 'backfill'");
          }
          await tx.query("insert into price_history_repair (id) values (1) on conflict (id) do nothing");
        }
      }
      const stored = await readStored(tx);
      for (const player of PLAYERS) {
        const rows = stored.get(player.id) ?? [];
        if (rows.length === 0) {
          if (!allowBackfill) continue;
          const computed = compute(player).filter((point) => point.date < asOf);
          await insertPoints(tx, player.id, computed, "backfill");
          continue;
        }
        let last = rows[rows.length - 1]!;
        const additions: PricePoint[] = [];
        let date = nextDate(last.date);
        while (date < asOf) {
          const point = extend(player, last, date);
          additions.push(point);
          last = point;
          date = nextDate(date);
        }
        if (additions.length > 0) await insertPoints(tx, player.id, additions, "daily");
      }
      return await readStored(tx);
    });
  } catch (error) {
    console.error(
      `[price-history] could not read or store price history: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return null;
  }
}
