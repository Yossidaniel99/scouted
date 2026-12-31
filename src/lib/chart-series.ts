import { asNumber, sql } from "./db";
import {
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "./quote-change";
import { slimReconstructionSeries, weekStartUtc } from "./reconstruction-slim";

export { weekStartUtc };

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

/** Charts read slim reconstruction plus live history. No third stored copy. */
export async function readChartSeries(playerId: string): Promise<ChartPoint[]> {
  const [live, reconstructed] = await Promise.all([
    sql<{ price_date: string | Date; price: string | number; origin: string; factors: unknown }>(
      `select price_date, price, origin, factors
       from price_history where player_id = $1 order by price_date`,
      [playerId],
    ).catch(() => []),
    sql<{ price_date: string | Date; price: string | number }>(
      `select price_date, price
       from price_reconstruction where player_id = $1 order by price_date`,
      [playerId],
    ).catch(() => []),
  ]);
  const recon = slimReconstructionSeries(
    reconstructed.map((row) => ({
      date: dateOnly(row.price_date),
      price: asNumber(row.price),
      origin: RECONSTRUCTION_ORIGIN,
    })),
  );
  const points = mergeQuoteHistory(
    live.map((row) => ({
      date: dateOnly(row.price_date),
      price: asNumber(row.price),
      origin: row.origin,
      factors: row.factors,
    })),
    recon,
  );
  return downsampleChartSeries(points);
}

/** Kept so existing maintenance callers stay valid after the chart table was dropped. */
export async function rebuildChartSeries(): Promise<number> {
  return 0;
}
