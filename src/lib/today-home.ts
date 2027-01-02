import { asNumber, sql } from "./db";
import { readDailyCallsState } from "./daily-calls";
import { listDuels } from "./duels";
import { readPlayStreak } from "./play-streak";
import { readYesterdayBestCall } from "./yesterday-best-call";
import { readUserDivision } from "./seasons";

export async function readTodayHome(userId: number) {
  const [calls, streak, duels, yesterday, division, tradeRows] = await Promise.all([
    readDailyCallsState(userId).catch(() => null),
    readPlayStreak(userId).catch(() => null),
    listDuels(userId).catch(() => []),
    readYesterdayBestCall().catch(() => null),
    readUserDivision(userId).catch(() => null),
    sql<{ cnt: string | number }>("select count(*) as cnt from trades where user_id = $1", [userId]),
  ]);
  const openDuels = duels.filter((duel) => duel.status !== "closed");
  const submitted = Boolean(calls?.mine);
  let suggested = { href: "/calls", label: "Submit today's Daily Calls" };
  if (!submitted && calls?.window.status === "open") {
    suggested = { href: "/calls", label: "Submit today's Daily Calls" };
  } else if (asNumber(tradeRows[0]?.cnt ?? 0) === 0) {
    suggested = { href: "/market", label: "Make your first trade" };
  } else if (openDuels.length > 0) {
    suggested = { href: "/duels", label: "Check your open duel" };
  } else {
    suggested = { href: "/market", label: "Scout the market" };
  }
  return {
    calls,
    streak,
    openDuels,
    yesterday,
    division,
    suggested,
    personalYesterday: calls?.previous ?? null,
  };
}
