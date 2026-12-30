import Link from "next/link";
import { formatCoins, formatPct } from "@/lib/format";
import type { QuoteCardData } from "@/lib/market";
import { PlayerAvatar } from "./PlayerAvatar";
import { Sparkline } from "./Sparkline";

export function QuoteRow({ quote }: { quote: QuoteCardData }) {
  const up = quote.changePct >= 0;
  return (
    <Link
      href={`/player/${quote.player.id}`}
      className="card"
      style={{
        display: "grid",
        gridTemplateColumns: "auto 1fr auto",
        gap: 12,
        alignItems: "center",
        padding: "12px 14px",
      }}
    >
      <PlayerAvatar player={quote.player} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
          <strong style={{ letterSpacing: "-0.02em" }}>{quote.player.shortName}</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            {quote.player.flag} {quote.player.position}
          </span>
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
          {quote.player.clubShort} · {quote.age}y
          {quote.player.prospect ? " · prospect" : ""}
        </div>
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontWeight: 700 }}>{formatCoins(quote.price)}</div>
        <div className={up ? "up" : "down"} style={{ fontSize: 12, fontWeight: 700 }}>
          {formatPct(quote.changePct)}
        </div>
        <div style={{ marginTop: 4, display: "flex", justifyContent: "flex-end" }}>
          <Sparkline values={quote.spark} />
        </div>
      </div>
    </Link>
  );
}
