import { asNumber, sql } from "./db";
import {
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "./quote-change";
import { riserWindowFromHistory } from "./recommendations";

const LOOKBACK_DAYS = 40;

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function pctChange(from: number, to: number): number {
  if (!(from > 0)) return 0;
  return Math.round(((to - from) / from) * 10000) / 100;
}

function shiftDate(iso: string, days: number): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export type HistoryChangeFields = {
  change7dPct: number | null;
  change7dFrom: string | null;
  change7dTo: string | null;
  change7dDays: number | null;
  change30dPct: number | null;
};

export function historyChangeFields(points: readonly QuoteHistoryPoint[]): HistoryChangeFields {
  const window = riserWindowFromHistory([...points]);
  const chart = mergeQuoteHistory(
    points.filter((point) => point.origin !== RECONSTRUCTION_ORIGIN),
    points.filter((point) => point.origin === RECONSTRUCTION_ORIGIN),
  );
  const last = chart[chart.length - 1];
  let change30dPct: number | null = null;
  if (last && chart.length >= 2) {
    const cutoff = shiftDate(last.date, -30);
    const anchor = [...chart].reverse().find((point) => point.date <= cutoff) ?? chart[0]!;
    change30dPct = pctChange(anchor.price, last.price);
  }
  return {
    change7dPct: window?.changePct ?? null,
    change7dFrom: window?.fromDate ?? null,
    change7dTo: window?.toDate ?? null,
    change7dDays: window?.days ?? null,
    change30dPct,
  };
}

/** Recompute stored 7d/30d fields from the last 40 days of live and reconstructed prices. */
export async function refreshHistoryChangeFields(): Promise<number> {
  const since = shiftDate(new Date().toISOString().slice(0, 10), -LOOKBACK_DAYS);
  let count = 0;
  let cursor: string | null = null;
  for (;;) {
    const players: { id: string }[] = await sql<{ id: string }>(
      "select id from players where ($1::text is null or id > $1) order by id limit 200",
      [cursor],
    );
    if (players.length === 0) break;
    cursor = players[players.length - 1]!.id;
    const batchIds = players.map((player) => player.id);
    const [liveRows, reconRows] = await Promise.all([
      sql<{
        player_id: string;
        price_date: string | Date;
        price: string | number;
        origin: string | null;
        factors: unknown;
      }>(
        `select player_id, price_date::text as price_date, price, origin,
                case when jsonb_typeof(factors) = 'object' and factors ? 'reset'
                     then '{"reset":{}}'::jsonb else null end as factors
         from price_history
         where price_date >= $1::date and player_id = any($2::text[])
         order by player_id, price_date`,
        [since, batchIds],
      ),
      sql<{
        player_id: string;
        price_date: string | Date;
        price: string | number;
        factors: unknown;
      }>(
        `select player_id, price_date::text as price_date, price
         from price_reconstruction
         where price_date >= $1::date and player_id = any($2::text[])
         order by player_id, price_date`,
        [since, batchIds],
      ),
    ]);
  
    const liveByPlayer = new Map<string, QuoteHistoryPoint[]>();
    for (const row of liveRows) {
      const list = liveByPlayer.get(row.player_id) ?? [];
      list.push({
        date: dateOnly(row.price_date),
        price: asNumber(row.price),
        origin: row.origin,
        factors: row.factors,
      });
      liveByPlayer.set(row.player_id, list);
    }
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
  
    const ids = new Set([...liveByPlayer.keys(), ...reconByPlayer.keys()]);
    const rows = [...ids].map((playerId) => {
      const merged = mergeQuoteHistory(liveByPlayer.get(playerId) ?? [], reconByPlayer.get(playerId) ?? []);
      return { playerId, ...historyChangeFields(merged) };
    });
    const CHUNK = 200;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const batch = rows.slice(i, i + CHUNK);
      const values: string[] = [];
      const args: unknown[] = [];
      let idx = 1;
      for (const row of batch) {
        values.push(
          `($${idx++}, $${idx++}::numeric, $${idx++}::date, $${idx++}::date, $${idx++}::int, $${idx++}::numeric)`,
        );
        args.push(
          row.playerId,
          row.change7dPct,
          row.change7dFrom,
          row.change7dTo,
          row.change7dDays,
          row.change30dPct,
        );
      }
      await sql(
        `update players p
         set change_7d_pct = v.change_7d_pct,
             change_7d_from = v.change_7d_from,
             change_7d_to = v.change_7d_to,
             change_7d_days = v.change_7d_days,
             change_30d_pct = v.change_30d_pct
         from (values ${values.join(", ")}) as v(
           id, change_7d_pct, change_7d_from, change_7d_to, change_7d_days, change_30d_pct
         )
         where p.id = v.id
           and (p.change_7d_pct, p.change_7d_from, p.change_7d_to, p.change_7d_days, p.change_30d_pct)
             is distinct from
               (v.change_7d_pct, v.change_7d_from, v.change_7d_to, v.change_7d_days, v.change_30d_pct)`,
        args,
      );
    }
    count += rows.length;
  }
  return count;
}
