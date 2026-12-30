import { asNumber, sql } from "./db";
import { displayedQuoteFromHistory, type QuoteHistoryPoint } from "./quote-change";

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
  return updated;
}
