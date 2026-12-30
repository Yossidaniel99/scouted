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

export function lastResetIndex(points: readonly QuoteHistoryPoint[]): number {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (isResetPoint(points[i]!)) return i;
  }
  return -1;
}

/**
 * Daily %, weekly %, and sparkline are measured only on the post-reset window.
 * A model-version reset is a rebaseline, not a market move, so the reset day
 * itself prints 0% and the sparkline starts at the new price.
 *
 * After launch, a 10-day model phase-in is origin=daily: those capped steps
 * stay visible as real published price changes.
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
  const resetIdx = lastResetIndex(points);
  const window = resetIdx >= 0 ? points.slice(resetIdx) : [...points];
  const lastResetDate = resetIdx >= 0 ? points[resetIdx]!.date : null;

  let changePct = 0;
  let prevPrice = last.price;
  if (!isResetPoint(last) && window.length >= 2) {
    const prev = window[window.length - 2]!;
    prevPrice = prev.price;
    changePct = pctChange(prev.price, last.price);
  } else if (!isResetPoint(last) && resetIdx < 0 && points.length >= 2) {
    const prev = points[points.length - 2]!;
    prevPrice = prev.price;
    changePct = pctChange(prev.price, last.price);
  }

  const weekAnchor = window[Math.max(0, window.length - 8)] ?? window[0]!;
  const weekChangePct = window.length <= 1 ? 0 : pctChange(weekAnchor.price, last.price);

  const spark = window.slice(-14).map((point) => point.price);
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
 * Pre-reset rows stay in the database, but they are a different model level,
 * so charts and sparklines start at the latest reset instead of drawing the
 * reset jump as a market move. Prices are not rescaled.
 */
export function postResetHistory<T extends QuoteHistoryPoint>(
  points: readonly T[],
): T[] {
  const resetIdx = lastResetIndex(points);
  return resetIdx >= 0 ? points.slice(resetIdx) : [...points];
}

export function sharePriceChartSeries(points: readonly QuoteHistoryPoint[]): {
  values: number[];
  labels: [string, string];
  resetDate: string | null;
} {
  const window = postResetHistory(points);
  const values = window.map((point) => point.price);
  if (values.length === 1) values.push(values[0]!);
  const resetIdx = lastResetIndex(points);
  return {
    values,
    labels: [window[0]?.date ?? "", window[window.length - 1]?.date ?? ""],
    resetDate: resetIdx >= 0 ? points[resetIdx]!.date : null,
  };
}

/** Keep spark colour aligned with the printed daily %. */
export function sparklineTone(changePct: number): "up" | "down" | "flat" {
  if (changePct > 0) return "up";
  if (changePct < 0) return "down";
  return "flat";
}
