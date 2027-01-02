import type { DailyCallView } from "./daily-calls";

export function personalYesterdaySummary(call: DailyCallView | null): string | null {
  if (!call) return null;
  if (call.score == null) return "Yesterday: waiting on the close";
  const total = call.picks.length || 3;
  const right = call.picks.filter((pick) => pick.correct).length;
  return `Yesterday: ${right}/${total} right, +${call.score} pts`;
}
