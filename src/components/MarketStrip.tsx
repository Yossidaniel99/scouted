import Link from "next/link";
import { CallsCountdown } from "@/components/CallsCountdown";
import { formatPct } from "@/lib/format";
import type { IndexSnapshot } from "@/lib/exchange-index";
import type { YesterdayBestCall } from "@/lib/yesterday-best-call";
import { readCallsBanner } from "@/lib/daily-calls";

export async function MarketStrip({
  index,
  yesterday,
}: {
  index: IndexSnapshot;
  yesterday: YesterdayBestCall;
}) {
  const banner = await readCallsBanner().catch(() => null);
  const locked = banner ? banner.status !== "open" : true;
  const yesterdayLabel =
    yesterday.status === "ready" && yesterday.best
      ? yesterday.best.shortName
      : yesterday.status === "waiting"
        ? "Waiting on the close"
        : "No scored call";
  return (
    <section
      className="card"
      style={{
        padding: "10px 12px",
        display: "grid",
        gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
        gap: 8,
        alignItems: "center",
      }}
    >
      <div>
        <div className="muted" style={{ fontSize: 11 }}>Index</div>
        <strong>{index.level.toFixed(2)}</strong>
        <div className={index.returnPct >= 0 ? "up" : "down"} style={{ fontSize: 12 }}>
          {formatPct(index.returnPct)}
        </div>
      </div>
      <div style={{ display: "grid", gap: 4, justifyItems: "start" }}>
        <div className="muted" style={{ fontSize: 11 }}>Daily Calls</div>
        {banner ? (
          <CallsCountdown
            targetIso={locked ? banner.resolvesAfter : banner.locksAt}
            label={locked ? "Resolves" : "Locks"}
            compact
          />
        ) : (
          <strong>—</strong>
        )}
        <Link href="/calls" className="tap-link" style={{ fontSize: 12, minHeight: 44, marginTop: 2 }}>
          Play
        </Link>
      </div>
      <div>
        <div className="muted" style={{ fontSize: 11 }}>Yesterday</div>
        <strong style={{ fontSize: 13 }}>{yesterdayLabel}</strong>
        {yesterday.status === "ready" && yesterday.best ? (
          <Link href="/calls/yesterday" className="tap-link" style={{ fontSize: 12 }}>
            Open
          </Link>
        ) : null}
      </div>
    </section>
  );
}
