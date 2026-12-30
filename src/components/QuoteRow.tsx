import Link from "next/link";
import { formatPct } from "@/lib/format";
import { Money } from "./Money";
import type { PlayerCardItem } from "@/lib/market-db";
import { PlayerCollectibleCard } from "./PlayerCollectibleCard";
import { Sparkline } from "./Sparkline";

export function QuoteRow({
  quote,
  showMedia = false,
}: {
  quote: PlayerCardItem;
  showMedia?: boolean;
}) {
  const up = quote.changePct >= 0;
  return (
    <Link
      href={`/player/${quote.id}`}
      className="card"
      style={{
        display: "grid",
        gridTemplateColumns: "auto 1fr auto",
        gap: 12,
        alignItems: "center",
        padding: "8px 12px",
      }}
    >
      <PlayerCollectibleCard
        variant="compact"
        showMedia={showMedia}
        player={{
          name: quote.name,
          shortName: quote.shortName,
          initials: quote.initials,
          position: quote.position,
          flag: quote.flag,
          nationality: quote.nationality,
          club: quote.club,
          clubShort: quote.clubShort,
          clubColor: quote.clubColor,
          clubLogoUrl: quote.clubLogoUrl,
          photoUrl: quote.photoUrl,
          shirtNumber: quote.shirtNumber,
          modelValue: quote.modelValue,
          seasonRating: quote.seasonRating,
          recentAvgRating: quote.recentAvgRating,
          recentGamesCount: quote.recentGamesCount,
          recentMinutes: quote.recentMinutes,
        }}
      />
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            display: "flex",
            gap: 6,
            alignItems: "baseline",
            flexWrap: "wrap",
          }}
        >
          <strong style={{ letterSpacing: "-0.02em" }}>{quote.shortName}</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            {quote.flag ? `${quote.flag} ` : ""}
            {quote.position}
          </span>
          {quote.injured && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 999,
                background: "rgba(255, 92, 92, 0.14)",
                color: "#ff7b7b",
              }}
            >
              Injured
            </span>
          )}
          {!quote.active && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "1px 6px",
                borderRadius: 999,
                background: "rgba(255, 255, 255, 0.08)",
                color: "var(--muted)",
              }}
            >
              Sell only
            </span>
          )}
        </div>
        <div
          className="muted"
          style={{
            fontSize: 12,
            marginTop: 2,
            display: "flex",
            alignItems: "center",
            gap: 5,
            flexWrap: "wrap",
          }}
        >
          {showMedia && quote.clubLogoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={quote.clubLogoUrl}
              alt=""
              width={14}
              height={14}
              loading="lazy"
              style={{ width: 14, height: 14, objectFit: "contain" }}
            />
          )}
          <span>{quote.clubShort}</span>
          <span>·</span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "1px 6px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.06)",
            }}
          >
            {quote.league}
          </span>
          {quote.age != null && (
            <>
              <span>·</span>
              <span>{quote.age}y</span>
            </>
          )}
        </div>
      </div>
      <div style={{ textAlign: "right" }}>
        {quote.priceValued ? (
          <>
            <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: "-0.03em" }}>
              <Money coins={quote.price} />
            </div>
            <div className={up ? "up" : "down"} style={{ fontSize: 12, fontWeight: 700 }}>
              {formatPct(quote.changePct)}
            </div>
            <div style={{ marginTop: 4, display: "flex", justifyContent: "flex-end" }}>
              <Sparkline values={quote.spark} changePct={quote.changePct} />
            </div>
          </>
        ) : (
          <span
            className="muted"
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "3px 8px",
              borderRadius: 999,
              background: "rgba(255, 255, 255, 0.06)",
              display: "inline-block",
              whiteSpace: "nowrap",
            }}
          >
            Valuation coming soon
          </span>
        )}
      </div>
    </Link>
  );
}
