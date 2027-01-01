import { MODEL_META, computeExchangeXIValue, evaluatePlayerDaily } from "./valuation";
import type { ModelValueInput, RecentFormInput, SourcedNewsInput } from "./valuation";

export const RECONSTRUCTION_METHOD = "model_reconstruction" as const;
export const RECONSTRUCTION_LOOKBACK_DAYS = 365;
export const JOIN_CAP_FRAC = MODEL_META.dailyMoveCapPct / 100;

export type ReconstructionDayInput = {
  date: string;
  modelInput: ModelValueInput;
  recentForm: RecentFormInput;
  newsItems?: readonly SourcedNewsInput[];
  /** Curated fee anchor already scaled by rights_pct, in coins. */
  feeAnchorValue?: number | null;
  feeAnchorWeight?: number | null;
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
  /** True when the series was level-rescaled to meet the live join price. */
  anchored: boolean;
  joinFactor: number;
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

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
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

export const JOIN_RECONCILE_VERSION = 2;

/**
 * Join reconciliation (level rescale).
 *
 * The replayed model can end at a different level from the first live price,
 * for example because pre-launch news inputs are not stored point in time.
 * When the last reconstructed day cannot reach the live join price within one
 * ±6% step, every reconstructed price is multiplied by the same factor
 * joinPrice / rawLastPrice. Relative day-to-day moves driven by real data are
 * preserved exactly (up to cent rounding), the last reconstructed day equals
 * the live join price, and no artificial slide or jump is created near the
 * join. Series that already join within the cap are left unchanged.
 */
export function reconcileSeriesToJoinPrice(
  points: readonly ReconstructedPoint[],
  joinPrice: number,
): ReconstructedPoint[] {
  if (points.length === 0 || !(joinPrice > 0)) return [...points];
  const last = points[points.length - 1]!;
  if (!(last.price > 0) || !exceedsDailyCap(last.price, joinPrice)) return [...points];
  const factor = joinPrice / last.price;
  const out = points.map((point) => ({
    ...point,
    // Keep 4 decimals (the column precision) so rounding a scaled series
    // cannot push a capped ±6% step past the cap.
    price: Math.max(0.0001, round4(point.price * factor)),
  }));
  out[out.length - 1]!.price = round4(joinPrice);
  for (let i = 0; i < out.length; i += 1) {
    const prev = i === 0 ? out[i]!.price : out[i - 1]!.price;
    out[i]!.changePct = i === 0 ? 0 : pctChange(prev, out[i]!.price);
  }
  return out;
}

/**
 * Replay the daily valuation model over point-in-time inputs, using the
 * original direct-to-target daily step so reconstructed history is unchanged.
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
    const raw = computeExchangeXIValue(day.modelInput).modelValue;
    const feeWeight = day.feeAnchorWeight ?? 0;
    const feeValue = day.feeAnchorValue;
    const blended =
      feeValue != null && feeWeight > 0
        ? Math.round(((1 - feeWeight) * raw + feeWeight * feeValue) * 100) / 100
        : null;
    const evalRes = evaluatePlayerDaily({
      modelInput: day.modelInput,
      recentForm: day.recentForm,
      newsItems: day.newsItems ?? [],
      prevPrice,
      asOfDate: day.date,
      legacyDailyMove: true,
      dampedModelValue: blended,
      allowModelValueIncrease: blended != null,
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
  let joinFactor = 1;
  let out = points;
  if (joinPrice != null && joinPrice > 0 && rawLastPrice != null && exceedsDailyCap(rawLastPrice, joinPrice)) {
    out = reconcileSeriesToJoinPrice(points, joinPrice);
    anchored = true;
    joinFactor = rawLastPrice > 0 ? joinPrice / rawLastPrice : 1;
  }

  return {
    points: out,
    anchored,
    joinFactor,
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
