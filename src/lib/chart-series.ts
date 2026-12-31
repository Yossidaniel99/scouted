import { asNumber, sql } from "./db";
import {
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "./quote-change";

export const CHART_DAILY_DAYS = 35;

export type ChartPoint = {
  date: string;
  price: number;
  origin: string;
  grain: "daily" | "weekly";
};

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function shiftDate(iso: string, days: number): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

/** Monday-start week key, matching Postgres date_trunc('week', date). */
export function weekStartUtc(iso: string): string {
  const cursor = new Date(`${iso}T00:00:00Z`);
  const day = cursor.getUTCDay() || 7;
  cursor.setUTCDate(cursor.getUTCDate() - day + 1);
  return cursor.toISOString().slice(0, 10);
}

/**
 * Daily points for the last ~35 days; weekly points (last print of each week)
 * for older history. Always keeps the first point, last reconstruction point,
 * first live point and last point so the dashed/solid join stays visible and
 * the series ends on the current price.
 */
export function downsampleChartSeries(
  points: readonly QuoteHistoryPoint[],
): ChartPoint[] {
  const live = points.filter((point) => point.origin !== RECONSTRUCTION_ORIGIN);
  const recon = points.filter((point) => point.origin === RECONSTRUCTION_ORIGIN);
  const merged = mergeQuoteHistory(live, recon).filter((point) => point.price > 0);
  if (merged.length === 0) return [];

  const last = merged[merged.length - 1]!;
  const cutoff = shiftDate(last.date, -CHART_DAILY_DAYS);
  const keep = new Map<string, ChartPoint>();

  const add = (point: QuoteHistoryPoint, grain: "daily" | "weekly") => {
    keep.set(point.date, {
      date: point.date,
      price: point.price,
      origin: point.origin ?? "daily",
      grain,
    });
  };

  for (const point of merged) {
    if (point.date >= cutoff) add(point, "daily");
  }

  const older = merged.filter((point) => point.date < cutoff);
  const weeklyLast = new Map<string, QuoteHistoryPoint>();
  for (const point of older) {
    weeklyLast.set(weekStartUtc(point.date), point);
  }
  for (const point of weeklyLast.values()) add(point, "weekly");

  add(merged[0]!, merged[0]!.date >= cutoff ? "daily" : "weekly");
  add(last, "daily");

  const reconPoints = merged.filter((point) => point.origin === RECONSTRUCTION_ORIGIN);
  if (reconPoints.length > 0) {
    const lastRecon = reconPoints[reconPoints.length - 1]!;
    add(lastRecon, lastRecon.date >= cutoff ? "daily" : "weekly");
  }
  const firstLive = merged.find((point) => point.origin !== RECONSTRUCTION_ORIGIN);
  if (firstLive) add(firstLive, firstLive.date >= cutoff ? "daily" : "weekly");

  return [...keep.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const REBUILD_SQL = `
with bounds as (
  select player_id, min(price_date) as first_date, max(price_date) as last_date
  from merged_quote_history
  where ($1::text is null or player_id = $1)
  group by player_id
),
daily as (
  select m.player_id, m.price_date, m.price, m.origin, 'daily'::text as grain
  from merged_quote_history m
  join bounds b on b.player_id = m.player_id
  where m.price_date >= (b.last_date - $2::int)
),
weekly as (
  select distinct on (m.player_id, date_trunc('week', m.price_date::timestamp))
    m.player_id, m.price_date, m.price, m.origin, 'weekly'::text as grain
  from merged_quote_history m
  join bounds b on b.player_id = m.player_id
  where m.price_date < (b.last_date - $2::int)
  order by m.player_id, date_trunc('week', m.price_date::timestamp), m.price_date desc
),
first_pts as (
  select m.player_id, m.price_date, m.price, m.origin,
         case when m.price_date >= (b.last_date - $2::int) then 'daily' else 'weekly' end as grain
  from merged_quote_history m
  join bounds b on b.player_id = m.player_id
  where m.price_date = b.first_date or m.price_date = b.last_date
),
last_recon as (
  select distinct on (m.player_id)
    m.player_id, m.price_date, m.price, m.origin,
    case when m.price_date >= (b.last_date - $2::int) then 'daily' else 'weekly' end as grain
  from merged_quote_history m
  join bounds b on b.player_id = m.player_id
  where m.origin = 'model_reconstruction'
  order by m.player_id, m.price_date desc
),
first_live as (
  select distinct on (m.player_id)
    m.player_id, m.price_date, m.price, m.origin,
    case when m.price_date >= (b.last_date - $2::int) then 'daily' else 'weekly' end as grain
  from merged_quote_history m
  join bounds b on b.player_id = m.player_id
  where m.origin <> 'model_reconstruction'
  order by m.player_id, m.price_date asc
),
combined as (
  select distinct on (player_id, price_date)
    player_id, price_date, price, origin, grain
  from (
    select * from daily
    union all
    select * from weekly
    union all
    select * from first_pts
    union all
    select * from last_recon
    union all
    select * from first_live
  ) s
  order by player_id, price_date, case when grain = 'daily' then 0 else 1 end
)
insert into player_chart_points (player_id, price_date, price, origin, grain)
select player_id, price_date, price, origin, grain from combined
`;

export async function rebuildChartSeries(playerId?: string | null): Promise<number> {
  await sql(
    "delete from player_chart_points where ($1::text is null or player_id = $1)",
    [playerId ?? null],
  );
  await sql(REBUILD_SQL, [playerId ?? null, CHART_DAILY_DAYS]);
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from player_chart_points where ($1::text is null or player_id = $1)",
    [playerId ?? null],
  );
  return asNumber(rows[0]?.cnt ?? 0);
}

export async function readChartSeries(playerId: string): Promise<ChartPoint[]> {
  const query = () =>
    sql<{
      price_date: string | Date;
      price: string | number;
      origin: string;
      grain: "daily" | "weekly";
    }>(
      `select price_date, price, origin, grain
       from player_chart_points
       where player_id = $1
       order by price_date`,
      [playerId],
    ).catch(() => []);

  let rows = await query();
  if (rows.length === 0) {
    await rebuildChartSeries(playerId).catch(() => 0);
    rows = await query();
  }
  return rows.map((row) => ({
    date: dateOnly(row.price_date),
    price: asNumber(row.price),
    origin: row.origin,
    grain: row.grain,
  }));
}
