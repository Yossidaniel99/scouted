import Link from "next/link";
import { formatPct } from "@/lib/format";
import type { YesterdayBestCall } from "@/lib/yesterday-best-call";

export function YesterdayBestCallCard({
  reveal,
  compact = false,
}: {
  reveal: YesterdayBestCall;
  compact?: boolean;
}) {
  return (
    <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <strong>Yesterday&apos;s best call</strong>
        {reveal.status === "ready" && reveal.best ? (
          <Link href="/calls/yesterday" className="tap-link muted" style={{ fontSize: 13 }}>
            Open
          </Link>
        ) : null}
      </div>
      {reveal.status === "waiting" ? (
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Yesterday&apos;s Daily Calls are waiting on the next daily price update.
        </p>
      ) : reveal.status === "empty" || !reveal.best ? (
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          {reveal.humanCallers > 0
            ? "Human callers submitted yesterday, and none of those picks rose at the next update."
            : "No human callers submitted Daily Calls yesterday."}
        </p>
      ) : (
        <>
          <div>
            <div style={{ fontSize: compact ? 22 : 28, fontWeight: 800, letterSpacing: "-0.04em" }}>
              {reveal.best.shortName}
            </div>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.45 }}>
              {reveal.best.callers.map((caller) => caller.displayName).join(", ")} called it.
              {" "}
              {reveal.best.callerCount} human caller{reveal.best.callerCount === 1 ? "" : "s"} picked this
              football player. Move {formatPct(reveal.best.changePct)}.
            </p>
          </div>
          {!compact && (
            <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
              {reveal.top.map((pick) => (
                <li key={pick.playerId}>
                  {pick.shortName} · {formatPct(pick.changePct)} · {pick.callerCount} caller
                  {pick.callerCount === 1 ? "" : "s"}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
