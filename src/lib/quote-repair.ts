import { asNumber, sql } from "./db";
import { displayedQuoteFromHistory, type QuoteHistoryPoint } from "./quote-change";
import { stepDailyPrice } from "./valuation";

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * Recompute displayed daily %, weekly %, and spark from stored price history,
 * excluding model-reset steps. Safe to run on boot after a pre-launch reset.
 */
export async function repairDisplayedQuotesFromHistory(): Promise<number> {
  const rows = await sql<{
    player_id: string;
    price_date: string | Date;
    price: string | number;
    origin: string;
    factors: unknown;
  }>(
    `select player_id, price_date, price, origin, factors
     from price_history
     order by player_id, price_date`,
  );
  const byPlayer = new Map<string, QuoteHistoryPoint[]>();
  for (const row of rows) {
    const list = byPlayer.get(row.player_id) ?? [];
    list.push({
      date: dateOnly(row.price_date),
      price: asNumber(row.price),
      origin: row.origin,
      factors: row.factors,
    });
    byPlayer.set(row.player_id, list);
  }

  let updated = 0;
  for (const [playerId, points] of byPlayer) {
    const quote = displayedQuoteFromHistory(points);
    await sql(
      `update players
       set prev_price = $2,
           change_pct = $3,
           week_change_pct = $4,
           spark = $5::jsonb
       where id = $1`,
      [playerId, quote.prevPrice, quote.changePct, quote.weekChangePct, JSON.stringify(quote.spark)],
    );
    updated += 1;
  }

  await sql(
    `update price_history
     set change_pct = 0
     where origin = 'reset' and change_pct <> 0`,
  );
  await repairOverCapDailyMoves();
  return updated;
}

/** Pull any published daily step back inside ±6% of the previous stored price. */
export async function repairOverCapDailyMoves(): Promise<number> {
  const rows = await sql<{
    player_id: string;
    price_date: string | Date;
    price: string | number;
    origin: string;
  }>(
    `select player_id, price_date, price, origin
     from price_history
     order by player_id, price_date`,
  );
  const byPlayer = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byPlayer.get(row.player_id) ?? [];
    list.push(row);
    byPlayer.set(row.player_id, list);
  }
  let repaired = 0;
  for (const [playerId, points] of byPlayer) {
    if (points.length < 2) continue;
    const prev = points[points.length - 2]!;
    const last = points[points.length - 1]!;
    if (last.origin === "reset") continue;
    const prevPrice = asNumber(prev.price);
    const lastPrice = asNumber(last.price);
    if (!(prevPrice > 0)) continue;
    const capped = stepDailyPrice(prevPrice, lastPrice);
    if (Math.abs(capped.dailyPrice - lastPrice) < 0.001 && Math.abs(capped.changePct) <= 6) continue;
    const date = last.price_date instanceof Date ? last.price_date.toISOString().slice(0, 10) : String(last.price_date).slice(0, 10);
    await sql(
      `update price_history
       set price = $3, change_pct = $4
       where player_id = $1 and price_date = $2::date`,
      [playerId, date, capped.dailyPrice, capped.changePct],
    );
    await sql(
      `update players
       set current_price = $2, change_pct = $3
       where id = $1`,
      [playerId, capped.dailyPrice, capped.changePct],
    );
    repaired += 1;
  }
  if (repaired > 0) console.log(`[price] repaired ${repaired} daily moves that printed past the ±6% cap`);
  return repaired;
}
