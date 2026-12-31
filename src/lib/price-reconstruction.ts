import { MODEL_META, evaluatePlayerDaily } from "./valuation";
import type { ModelValueInput, RecentFormInput, SourcedNewsInput } from "./valuation";

export const RECONSTRUCTION_METHOD = "model_reconstruction" as const;
export const RECONSTRUCTION_LOOKBACK_DAYS = 365;
export const JOIN_CAP_FRAC = MODEL_META.dailyMoveCapPct / 100;

export type ReconstructionDayInput = {
  date: string;
  modelInput: ModelValueInput;
  recentForm: RecentFormInput;
  newsItems?: readonly SourcedNewsInput[];
};

export type ReconstructedPoint = {
  date: string;
  price: number;
  changePct: number;
  targetPrice: number;
  origin: typeof RECONSTRUCTION_METHOD;
  capped: boolean;
  carried: boolean;
};

export type ReconstructionResult = {
  points: ReconstructedPoint[];
  anchored: boolean;
  joinPrice: number | null;
  joinDate: string | null;
  rawLastPrice: number | null;
};

function pctChange(from: number, to: number): number {
  if (!(from > 0)) return 0;
  return round2(((to - from) / from) * 100);
}

export function addUtcDays(date: string, days: number): string {
  const cursor = new Date(`${date}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + days);
  return cursor.toISOString().slice(0, 10);
}

export function reconstructionWindow(asOf: string, lookbackDays = RECONSTRUCTION_LOOKBACK_DAYS): {
  start: string;
  end: string;
} {
  return { start: addUtcDays(asOf, -lookbackDays), end: addUtcDays(asOf, -1) };
}

/** True when moving from `from` to `to` would print past the live ±6% daily cap. */
export function exceedsDailyCap(from: number, to: number): boolean {
  if (!(from > 0) || !(to > 0)) return true;
  return Math.abs(to / from - 1) > JOIN_CAP_FRAC + 1e-9;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Lowest 2-decimal price from which `joinPrice` is reachable in one +6% step. */
export function minPriceForJoin(joinPrice: number): number {
  let price = Math.ceil((joinPrice / (1 + JOIN_CAP_FRAC)) * 100 - 1e-9) / 100;
  while (joinPrice > price * (1 + JOIN_CAP_FRAC) + 1e-9) price = round2(price + 0.01);
  return Math.max(0.5, price);
}

/** Highest 2-decimal price from which `joinPrice` is reachable in one -6% step. */
export function maxPriceForJoin(joinPrice: number): number {
  let price = Math.floor((joinPrice / (1 - JOIN_CAP_FRAC)) * 100 + 1e-9) / 100;
  while (joinPrice < price * (1 - JOIN_CAP_FRAC) - 1e-9) price = round2(price - 0.01);
  return Math.max(0.5, price);
}

export function seriesRespectsDailyCap(points: readonly { price: number }[]): boolean {
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1]!.price;
    const next = points[i]!.price;
    const upper = prev * (1 + JOIN_CAP_FRAC);
    const lower = prev * (1 - JOIN_CAP_FRAC);
    if (next > upper + 0.005 || next < Math.max(0.5, lower) - 0.005) return false;
  }
  return true;
}

/**
 * Walk the live ±6% cap backward from the published join price so the last
 * reconstructed day can lead into live trading without a cliff.
 * Daily percentage moves from the forward replay are preserved wherever the
 * cap still allows them.
 */
export function anchorSeriesToJoinPrice(
  points: readonly ReconstructedPoint[],
  joinPrice: number,
): ReconstructedPoint[] {
  if (points.length === 0 || !(joinPrice > 0)) return [...points];
  const last = points[points.length - 1]!;
  if (!exceedsDailyCap(last.price, joinPrice)) return [...points];

  const anchored = points.map((point) => ({ ...point }));
  const lastIdx = anchored.length - 1;
  if (joinPrice > anchored[lastIdx]!.price) {
    anchored[lastIdx]!.price = minPriceForJoin(joinPrice);
  } else {
    anchored[lastIdx]!.price = maxPriceForJoin(joinPrice);
  }

  for (let i = lastIdx - 1; i >= 0; i -= 1) {
    const next = anchored[i + 1]!.price;
    const current = anchored[i]!;
    if (!exceedsDailyCap(current.price, next)) continue;
    current.price = next > current.price ? minPriceForJoin(next) : maxPriceForJoin(next);
  }

  for (let i = 0; i < anchored.length; i += 1) {
    const prev = i === 0 ? anchored[i]!.price : anchored[i - 1]!.price;
    anchored[i]!.changePct = i === 0 ? 0 : pctChange(prev, anchored[i]!.price);
  }
  return anchored;
}

/**
 * Replay the current daily valuation model over point-in-time inputs.
 * Missing inputs must already have been carried forward by the caller.
 * The first day opens at the model target, matching a first live valuation.
 */
export function reconstructDailySeries(input: {
  days: readonly ReconstructionDayInput[];
  joinPrice?: number | null;
  joinDate?: string | null;
}): ReconstructionResult {
  const points: ReconstructedPoint[] = [];
  let prevPrice: number | null = null;

  for (const day of input.days) {
    const evalRes = evaluatePlayerDaily({
      modelInput: day.modelInput,
      recentForm: day.recentForm,
      newsItems: day.newsItems ?? [],
      prevPrice,
      asOfDate: day.date,
    });
    const price = evalRes.dailyPrice;
    points.push({
      date: day.date,
      price,
      changePct: prevPrice == null ? 0 : evalRes.changePct,
      targetPrice: evalRes.targetPrice,
      origin: RECONSTRUCTION_METHOD,
      capped: evalRes.capped,
      carried: false,
    });
    prevPrice = price;
  }

  const joinPrice = input.joinPrice ?? null;
  const joinDate = input.joinDate ?? null;
  const rawLastPrice = points.length > 0 ? points[points.length - 1]!.price : null;
  let anchored = false;
  let out = points;
  if (joinPrice != null && joinPrice > 0 && rawLastPrice != null && exceedsDailyCap(rawLastPrice, joinPrice)) {
    out = anchorSeriesToJoinPrice(points, joinPrice);
    anchored = true;
  }

  return {
    points: out,
    anchored,
    joinPrice,
    joinDate,
    rawLastPrice,
  };
}

export function downsampleSeries<T>(points: readonly T[], maxPoints: number): T[] {
  if (points.length <= maxPoints || maxPoints < 3) return [...points];
  const out: T[] = [];
  const last = points.length - 1;
  const inner = maxPoints - 2;
  out.push(points[0]!);
  for (let i = 1; i <= inner; i += 1) {
    const idx = Math.round((i * last) / (inner + 1));
    const point = points[idx]!;
    if (out[out.length - 1] !== point) out.push(point);
  }
  if (out[out.length - 1] !== points[last]) out.push(points[last]!);
  return out;
}

export function eachUtcDate(start: string, end: string): string[] {
  const dates: string[] = [];
  let cursor = start;
  while (cursor <= end) {
    dates.push(cursor);
    cursor = addUtcDays(cursor, 1);
  }
  return dates;
}
