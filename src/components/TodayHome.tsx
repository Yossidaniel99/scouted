import Link from "next/link";
import { CallsCountdown } from "@/components/CallsCountdown";
import { formatPct } from "@/lib/format";
import type { readTodayHome } from "@/lib/today-home";
import { personalYesterdaySummary } from "@/lib/yesterday-personal";

export function TodayHome({
  today,
}: {
  today: Awaited<ReturnType<typeof readTodayHome>>;
}) {
  const calls = today.calls;
  const locked = calls ? calls.window.status !== "open" : true;
  return (
    <section className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <strong>Today</strong>
      <div style={{ display: "grid", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <span>Daily Calls</span>
          <strong>{calls?.mine ? "Submitted" : calls?.window.status === "open" ? "Open" : "Locked"}</strong>
        </div>
        {calls ? (
          <CallsCountdown
            targetIso={locked ? calls.window.resolvesAfter : calls.window.locksAt}
            label={locked ? "Resolves after the close" : "Locks in"}
          />
        ) : null}
        <div className="muted" style={{ fontSize: 13 }}>
          {personalYesterdaySummary(today.personalYesterday) ??
            (today.yesterday?.status === "ready" && today.yesterday.best
              ? `Yesterday: ${today.yesterday.best.shortName} · ${formatPct(today.yesterday.best.changePct)}`
              : today.yesterday?.status === "waiting"
                ? "Yesterday: waiting on the close"
                : "Yesterday: no scored call")}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Play streak {today.streak?.streakCount ?? 0}
          {today.streak?.freezeAvailable ? " · 1 freeze ready" : ""}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Open duels {today.openDuels.length}
          {today.division ? ` · league rank #${today.division.rank ?? "—"}` : ""}
        </div>
      </div>
      <Link href={today.suggested.href} className="lime-btn">
        {today.suggested.label}
      </Link>
    </section>
  );
}
