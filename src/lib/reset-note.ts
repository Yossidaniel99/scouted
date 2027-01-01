export type ResetNote = {
  date: string;
  kind: "reset" | "realignment";
  previousPrice: number;
  newPrice: number;
};

type HistoryPoint = { date: string; factors: unknown };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Later one-time realignments rescale stored history, so amounts recorded by an
 * earlier reset or realignment no longer match the chart. Only the latest event
 * is on the current scale, so the page shows that one note.
 */
export function latestResetNote(history: HistoryPoint[]): ResetNote | null {
  const events: ResetNote[] = [];
  for (const point of history) {
    const factors = asRecord(point.factors);
    if (!factors) continue;
    const reset = asRecord(factors.reset);
    if (reset) {
      const previousPrice = num(reset.previousPrice);
      const newPrice = num(reset.resetPrice);
      if (previousPrice != null && newPrice != null) {
        events.push({ date: point.date, kind: "reset", previousPrice, newPrice });
      }
    }
    for (const key of ["realignmentYoungFee", "realignmentPartialRights", "realignmentCuratedFees3", "realignmentCuratedFees2", "realignmentCuratedFees", "realignmentFeeWeight", "realignmentInjuryTightened", "realignmentInjuryFee", "realignmentCorrectedData", "realignmentDamped", "realignmentCorrected", "realignment"]) {
      const marker = asRecord(factors[key]);
      if (!marker) continue;
      const previousPrice = num(marker.oldPrice);
      const newPrice = num(marker.newPrice);
      const date = typeof marker.date === "string" ? marker.date.slice(0, 10) : point.date;
      if (previousPrice != null && newPrice != null) {
        events.push({ date, kind: "realignment", previousPrice, newPrice });
        break;
      }
    }
  }
  if (events.length === 0) return null;
  events.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === "realignment" ? 1 : -1));
  return events[events.length - 1];
}
