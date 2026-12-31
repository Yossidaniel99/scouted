function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export type QuoteHistoryPoint = {
  date: string;
  price: number;
  origin?: string | null;
  factors?: unknown;
};

export type DisplayedQuote = {
  price: number;
  prevPrice: number;
  changePct: number;
  weekChangePct: number;
  spark: number[];
  lastResetDate: string | null;
};

export const RECONSTRUCTION_ORIGIN = "model_reconstruction";

function pctChange(from: number, to: number): number {
  if (!(from > 0)) return 0;
  return round2(((to - from) / from) * 100);
}

export function isResetPoint(point: QuoteHistoryPoint): boolean {
  if (point.origin === "reset") return true;
  const factors = point.factors;
  if (factors && typeof factors === "object" && !Array.isArray(factors) && "reset" in factors) {
    return true;
  }
  return false;
}

export function isReconstructionPoint(point: QuoteHistoryPoint): boolean {
  return point.origin === RECONSTRUCTION_ORIGIN;
}

export function lastResetIndex(points: readonly QuoteHistoryPoint[]): number {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (isResetPoint(points[i]!)) return i;
  }
  return -1;
}

/**
 * Chart and sparkline series: reconstructed pre-launch days, then live prices
 * from the latest model reset onward. Old-model live rows stay in the database
 * but are not plotted, and the reset itself is not drawn as a market move.
 */
export function mergeQuoteHistory(
  live: readonly QuoteHistoryPoint[],
  reconstructed: readonly QuoteHistoryPoint[] = [],
): QuoteHistoryPoint[] {
  const livePoints = [...live].sort((a, b) => a.date.localeCompare(b.date));
  const reconPoints = [...reconstructed]
    .filter((point) => isReconstructionPoint(point) || point.origin == null)
    .sort((a, b) => a.date.localeCompare(b.date));
  const resetIdx = lastResetIndex(livePoints);
  const liveWindow = resetIdx >= 0 ? livePoints.slice(resetIdx) : livePoints;
  const joinDate = liveWindow[0]?.date ?? null;
  const prefix = reconPoints.filter((point) => (joinDate ? point.date < joinDate : true));
  const liveDates = new Set(liveWindow.map((point) => point.date));
  return [...prefix.filter((point) => !liveDates.has(point.date)), ...liveWindow];
}

function liveWindow(points: readonly QuoteHistoryPoint[]): QuoteHistoryPoint[] {
  const live = points.filter((point) => !isReconstructionPoint(point));
  const resetIdx = lastResetIndex(live);
  return resetIdx >= 0 ? live.slice(resetIdx) : live;
}

/**
 * Daily % stays on the live post-reset window so a model reset is never a move.
 * Weekly % and the sparkline may use reconstructed pre-launch days, with the
 * reset day itself still excluded from the percentage.
 */
export function displayedQuoteFromHistory(
  points: readonly QuoteHistoryPoint[],
): DisplayedQuote {
  if (points.length === 0) {
    return {
      price: 0,
      prevPrice: 0,
      changePct: 0,
      weekChangePct: 0,
      spark: [],
      lastResetDate: null,
    };
  }

  const last = points[points.length - 1]!;
  const livePoints = points.filter((point) => !isReconstructionPoint(point));
  const live = liveWindow(points);
  const resetIdx = lastResetIndex(livePoints);
  const lastResetDate = resetIdx >= 0 ? livePoints[resetIdx]!.date : null;

  let changePct = 0;
  let prevPrice = last.price;
  if (!isResetPoint(last) && live.length >= 2) {
    const prev = live[live.length - 2]!;
    prevPrice = prev.price;
    changePct = pctChange(prev.price, last.price);
  }

  const chart = mergeQuoteHistory(
    points.filter((point) => !isReconstructionPoint(point)),
    points.filter((point) => isReconstructionPoint(point)),
  );
  const weekAnchor = chart[Math.max(0, chart.length - 8)] ?? chart[0]!;
  const weekChangePct =
    chart.length <= 1 || isResetPoint(last) ? 0 : pctChange(weekAnchor.price, last.price);

  const spark = chart.slice(-14).map((point) => point.price);
  if (spark.length === 1) spark.unshift(spark[0]!);

  return {
    price: last.price,
    prevPrice,
    changePct,
    weekChangePct,
    spark,
    lastResetDate,
  };
}

/**
 * Published prices that belong on the current model scale.
 * Pre-reset live rows stay in the database, but they are a different model level.
 * Reconstructed points are already on the current model and stay on the chart.
 */
export function postResetHistory<T extends QuoteHistoryPoint>(
  points: readonly T[],
): T[] {
  const live = points.filter((point) => !isReconstructionPoint(point));
  const recon = points.filter((point) => isReconstructionPoint(point));
  return mergeQuoteHistory(live, recon) as T[];
}

export function sharePriceChartSeries(points: readonly QuoteHistoryPoint[]): {
  values: number[];
  labels: [string, string];
  resetDate: string | null;
  reconstructionUntil: string | null;
  origins: Array<string | null>;
  dates: string[];
} {
  const window = postResetHistory(points);
  const values = window.map((point) => point.price);
  const origins = window.map((point) => point.origin ?? null);
  const dates = window.map((point) => point.date);
  if (values.length === 1) {
    values.push(values[0]!);
    origins.push(origins[0] ?? null);
    dates.push(dates[0] ?? "");
  }
  const livePoints = points.filter((point) => !isReconstructionPoint(point));
  const resetIdx = lastResetIndex(livePoints);
  const reconDates = window.filter((point) => isReconstructionPoint(point)).map((point) => point.date);
  return {
    values,
    labels: [dates[0] ?? "", dates[dates.length - 1] ?? ""],
    resetDate: resetIdx >= 0 ? livePoints[resetIdx]!.date : null,
    reconstructionUntil: reconDates.length > 0 ? reconDates[reconDates.length - 1]! : null,
    origins,
    dates,
  };
}

/** Keep spark colour aligned with the printed daily %. */
export function sparklineTone(changePct: number): "up" | "down" | "flat" {
  if (changePct > 0) return "up";
  if (changePct < 0) return "down";
  return "flat";
}
