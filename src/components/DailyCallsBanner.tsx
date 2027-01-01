import Link from "next/link";
import { CallsCountdown } from "@/components/CallsCountdown";
import { readCallsBanner } from "@/lib/daily-calls";

export async function DailyCallsBanner() {
  const banner = await readCallsBanner().catch(() => null);
  if (!banner) return null;
  const locked = banner.status !== "open";
  return (
    <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <strong>Daily Calls</strong>
        <Link href="/calls" className="muted" style={{ fontSize: 13 }}>
          Play
        </Link>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
        Pick three football players to rise by the next daily update. Rare correct calls score more.
        {banner.humanCallers > 0
          ? ` ${banner.humanCallers} human caller${banner.humanCallers === 1 ? "" : "s"} today.`
          : " No human callers yet today."}
      </p>
      <CallsCountdown
        targetIso={locked ? banner.resolvesAfter : banner.locksAt}
        label={locked ? "Resolves after the daily update" : "Calls lock in"}
      />
    </section>
  );
}
