import Link from "next/link";
import { Money } from "@/components/Money";
import { formatPct } from "@/lib/format";
import type { StarterPick } from "@/lib/starter-picks";

export function FirstSessionGuide({ picks }: { picks: StarterPick[] }) {
  if (picks.length === 0) return null;
  return (
    <section className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div>
        <strong>Your first three steps</strong>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.45 }}>
          1. Pick a football player. 2. Buy any slice — €100K of a star still works.
          3. Watch the next daily price update.
        </p>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        <span className="muted" style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.06em" }}>
          STARTER PICKS
        </span>
        {picks.map((pick) => (
          <Link
            key={pick.id}
            href={`/player/${pick.id}`}
            className="card"
            style={{
              padding: "10px 12px",
              display: "flex",
              justifyContent: "space-between",
              gap: 10,
              alignItems: "center",
              minHeight: 44,
            }}
          >
            <div>
              <strong>{pick.shortName}</strong>
              <div className="muted" style={{ fontSize: 12 }}>
                {pick.position} · {pick.club}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div style={{ fontWeight: 800 }}>
                <Money coins={pick.price} />
              </div>
              <div className={pick.changePct >= 0 ? "up" : "down"} style={{ fontSize: 12 }}>
                {formatPct(pick.changePct)}
              </div>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
