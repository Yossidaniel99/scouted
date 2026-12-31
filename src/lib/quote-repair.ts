import { asNumber, sql, withTransaction, type Queryable } from "./db";
import {
  displayedQuoteFromHistory,
  lastResetIndex,
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "./quote-change";
import { MODEL_META } from "./valuation";
import { invalidateMarketCache } from "./market-cache";

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/**
 * Recompute displayed daily %, weekly %, and spark from stored price history,
 * excluding model-reset steps. Safe to run on boot after a pre-launch reset.
 */
export async function repairDisplayedQuotesFromHistory(): Promise<number> {
  // Repair first so displayed percentages and sparklines use corrected prices.
  try {
    await repairOverCapDailyMoves();
  } catch (error) {
    console.error(
      "[price] rounding repair failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  // Load only a small batch of players at a time. A full year of reconstructed
  // prices for every player exhausts the server's memory.
  let updated = 0;
  let cursor: string | null = null;
  for (;;) {
    const players: { id: string }[] = await sql<{ id: string }>(
      "select id from players where ($1::text is null or id > $1) order by id limit 100",
      [cursor],
    );
    if (players.length === 0) break;
    cursor = players[players.length - 1]!.id;
    const ids = players.map((player) => player.id);
    const rows = await sql<{
      player_id: string;
      price_date: string | Date;
      price: string | number;
      origin: string;
      factors: unknown;
    }>(
      `select player_id, price_date::text as price_date, price, origin,
              case when jsonb_typeof(factors) = 'object' and factors ? 'reset'
                   then '{"reset":{}}'::jsonb else null end as factors
       from price_history
       where player_id = any($1::text[])
       order by player_id, price_date`,
      [ids],
    );
    const liveByPlayer = new Map<string, QuoteHistoryPoint[]>();
    for (const row of rows) {
      const list = liveByPlayer.get(row.player_id) ?? [];
      list.push({
        date: dateOnly(row.price_date),
        price: asNumber(row.price),
        origin: row.origin,
        factors: row.factors,
      });
      liveByPlayer.set(row.player_id, list);
    }

    const joinIds: string[] = [];
    const joinDates: string[] = [];
    for (const [playerId, live] of liveByPlayer) {
      const reset = lastResetIndex(live);
      joinIds.push(playerId);
      joinDates.push(live[reset >= 0 ? reset : 0]!.date);
    }
    // The sparkline needs at most 14 points; the weekly change needs 8.
    const reconRows = joinIds.length === 0 ? [] : await sql<{
      player_id: string;
      price_date: string | Date;
      price: string | number;
    }>(
      `select j.player_id, r.price_date, r.price
       from unnest($1::text[], $2::date[]) as j(player_id, join_date)
       cross join lateral (
         select price_date::text as price_date, price
         from price_reconstruction p
         where p.player_id = j.player_id and p.price_date < j.join_date
         order by p.price_date desc
         limit 14
       ) r
       order by j.player_id, r.price_date`,
      [joinIds, joinDates],
    );
    const reconByPlayer = new Map<string, QuoteHistoryPoint[]>();
    for (const row of reconRows) {
      const list = reconByPlayer.get(row.player_id) ?? [];
      list.push({
        date: dateOnly(row.price_date),
        price: asNumber(row.price),
        origin: RECONSTRUCTION_ORIGIN,
      });
      reconByPlayer.set(row.player_id, list);
    }

    const values: string[] = [];
    const args: unknown[] = [];
    for (const [playerId, live] of liveByPlayer) {
      const quote = displayedQuoteFromHistory(mergeQuoteHistory(live, reconByPlayer.get(playerId) ?? []));
      const n = args.length;
      values.push("($" + (n + 1) + "::text, $" + (n + 2) + "::numeric, $" + (n + 3) + "::numeric, $" + (n + 4) + "::numeric, $" + (n + 5) + "::jsonb)");
      args.push(playerId, quote.prevPrice, quote.changePct, quote.weekChangePct, JSON.stringify(quote.spark));
      updated += 1;
    }
    if (values.length > 0) {
      await sql(
        `update players p
         set prev_price = v.prev_price,
             change_pct = v.change_pct,
             week_change_pct = v.week_change_pct,
             spark = v.spark
         from (values ${values.join(", ")}) as v(id, prev_price, change_pct, week_change_pct, spark)
         where p.id = v.id
           and (p.prev_price, p.change_pct, p.week_change_pct, p.spark)
             is distinct from (v.prev_price, v.change_pct, v.week_change_pct, v.spark)`,
        args,
      );
    }
  }

  await sql(
    `update price_history
     set change_pct = 0
     where origin = 'reset' and change_pct <> 0`,
  );
  try {
    const { refreshHistoryChangeFields } = await import("./history-changes");
    await refreshHistoryChangeFields();
  } catch (error) {
    console.warn(
      "[quotes] 7d/30d change refresh failed:",
      error instanceof Error ? error.message : "unknown error",
    );
  }
  return updated;
}

type RepairCandidate = {
  player_id: string;
  price_date: string;
  price: string | number;
  prev_date: string;
  prev_price: string | number;
};

const CAP = MODEL_META.dailyMoveCapPct / 100;

/** Correct only a nearest-cent rounding error that crossed the daily cap. */
export function correctedRoundingPrice(prev: number, last: number): number | null {
  if (!Number.isFinite(prev) || !Number.isFinite(last) || prev < 0.5 || last < 0.5) return null;
  const eps = 1e-9;
  const near = (a: number, b: number) => Math.abs(a - b) <= eps;
  if (!near(last, Math.round(last * 100) / 100)) return null;
  const upper = prev * (1 + CAP);
  const lower = prev * (1 - CAP);
  if (last > upper + eps) {
    if (last - upper > 0.005 + eps || !near(last, Math.round(upper * 100) / 100)) return null;
    return Math.floor(upper * 100 + eps) / 100;
  }
  if (last < lower - eps && last > 0.5) {
    if (lower - last > 0.005 + eps || !near(last, Math.round(lower * 100) / 100)) return null;
    return Math.max(0.5, Math.ceil(lower * 100 - eps) / 100);
  }
  return null;
}

const CANDIDATE_QUERY = `with ranked as (
  select player_id, price_date, price, origin,
         case when jsonb_typeof(factors) = 'object' then factors ? 'reset' else false end as has_reset,
         row_number() over (partition by player_id order by price_date desc) as rn
  from price_history
)
select l.player_id, l.price_date::text as price_date, l.price,
       prev.price_date::text as prev_date, prev.price as prev_price
from ranked l
join ranked prev on prev.player_id = l.player_id and prev.rn = 2
join players p on p.id = l.player_id
where l.rn = 1
  and l.origin = 'daily'
  and not l.has_reset
  and prev.price >= 0.5
  and l.price >= 0.5
  and p.current_price = l.price
  and (
    (l.price > prev.price * $1::numeric and l.price <= prev.price * $1::numeric + 0.005)
    or
    (l.price < prev.price * $2::numeric and l.price >= prev.price * $2::numeric - 0.005)
  )
order by l.player_id`;

async function repairCandidates(query: Queryable["query"]): Promise<RepairCandidate[]> {
  const result = await query<RepairCandidate>(CANDIDATE_QUERY, [1 + CAP, 1 - CAP]);
  return result.rows.filter(
    (row) => correctedRoundingPrice(asNumber(row.prev_price), asNumber(row.price)) !== null,
  );
}

/** Repair only the latest rounding overshoot. Idempotent and safe on every boot. */
export async function repairOverCapDailyMoves(): Promise<number> {
  const initial = await repairCandidates(async <T>(text: string, params?: unknown[]) => ({
    rows: await sql<T>(text, params),
  }));
  if (initial.length === 0) return 0;

  const repaired = await withTransaction(async (tx) => {
    // Same lock as daily valuation publishing.
    await tx.query("select pg_advisory_xact_lock(7272745)");
    const candidates = await repairCandidates(tx.query.bind(tx));
    let count = 0;
    for (const row of candidates) {
      const prevPrice = asNumber(row.prev_price);
      const lastPrice = asNumber(row.price);
      const price = correctedRoundingPrice(prevPrice, lastPrice);
      if (price === null) continue;

      const history = await tx.query<{
        price_date: string;
        price: string | number;
        origin: string;
        factors: unknown;
      }>(
        "select price_date::text as price_date, price, origin, factors from price_history where player_id = $1 order by price_date",
        [row.player_id],
      );
      const points: QuoteHistoryPoint[] = history.rows.map((point) => ({
        date: dateOnly(point.price_date),
        price: dateOnly(point.price_date) === row.price_date ? price : asNumber(point.price),
        origin: point.origin,
        factors: point.factors,
      }));
      const quote = displayedQuoteFromHistory(points);

      const player = await tx.query<{ id: string }>(
        "select id from players where id = $1 and current_price = $2 for update",
        [row.player_id, lastPrice],
      );
      if (player.rows.length === 0) continue;

      const changed = await tx.query<{ player_id: string }>(
        `update price_history h
         set price = $3, change_pct = $4
         where h.player_id = $1
           and h.price_date = $2::date
           and h.price = $5
           and h.origin = 'daily'
           and (case when jsonb_typeof(h.factors) = 'object' then not (h.factors ? 'reset') else true end)
           and (
             (h.price > $7::numeric * $8::numeric and h.price <= $7::numeric * $8::numeric + 0.005)
             or
             (h.price < $7::numeric * $9::numeric and h.price >= $7::numeric * $9::numeric - 0.005)
           )
           and $3::numeric <= $7::numeric * $8::numeric
           and $3::numeric >= $7::numeric * $9::numeric
           and exists (
             select 1 from price_history prev
             where prev.player_id = h.player_id and prev.price_date = $6::date and prev.price = $7::numeric
           )
           and not exists (
             select 1 from price_history later
             where later.player_id = h.player_id and later.price_date > h.price_date
           )
         returning h.player_id`,
        [row.player_id, row.price_date, price, quote.changePct, lastPrice, row.prev_date, prevPrice, 1 + CAP, 1 - CAP],
      );
      if (changed.rows.length === 0) continue;

      const updated = await tx.query<{ id: string }>(
        `update players
         set current_price = $2,
             prev_price = $3,
             change_pct = $4,
             week_change_pct = $5,
             spark = $6::jsonb
         where id = $1 and current_price = $7
         returning id`,
        [row.player_id, price, quote.prevPrice, quote.changePct, quote.weekChangePct, JSON.stringify(quote.spark), lastPrice],
      );
      if (updated.rows.length !== 1) {
        throw new Error("Price changed during rounding repair for " + row.player_id);
      }
      count += 1;
    }
    return count;
  });
  if (repaired > 0) {
    invalidateMarketCache();
    console.log("[price] repaired " + repaired + " daily rounding errors that printed past the ±6% cap");
  }
  return repaired;
}
