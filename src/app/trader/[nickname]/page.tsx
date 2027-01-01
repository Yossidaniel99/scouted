import Link from "next/link";
import { notFound } from "next/navigation";
import { BotBadge } from "@/components/BotBadge";
import { LineupPitch } from "@/components/LineupPitch";
import { Money } from "@/components/Money";
import { TraderAvatar } from "@/components/TraderAvatar";
import { VsIndexCard } from "@/components/VsIndexCard";
import { BOT_BADGE_EXPLANATION } from "@/lib/bots-enabled";
import { formatPct, formatShares, STARTING_CASH } from "@/lib/format";
import { getPublicTrader } from "@/lib/portfolio";
import { sql } from "@/lib/db";
import { readTraderBadges } from "@/lib/seasons";

export const dynamic = "force-dynamic";

export default async function TraderProfilePage({
  params,
}: {
  params: Promise<{ nickname: string }>;
}) {
  const { nickname } = await params;
  const trader = await getPublicTrader(decodeURIComponent(nickname));
  if (!trader) notFound();
  const idRows = await sql<{ id: string | number }>(
    "select id from users where nickname_normalized = $1 limit 1",
    [trader.nickname.toLowerCase()],
  );
  const badges = idRows[0] ? await readTraderBadges(Number(idRows[0].id)).catch(() => []) : [];

  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <Link href="/leaderboard" className="muted" style={{ fontSize: 13 }}>
        ← Leaderboard
      </Link>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <TraderAvatar
          nickname={trader.displayName}
          isBot={trader.isBot}
          avatarSeed={trader.avatarSeed}
          avatarUrl={trader.avatarUrl}
          size={56}
        />
        <div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>{trader.displayName}</h1>
            {trader.isBot && <BotBadge />}
          </div>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            {trader.isBot
              ? `${trader.personaLabel} · computer-controlled rival`
              : `Human scout${trader.humanRank ? ` · human rank #${trader.humanRank}` : ""}`}
            {trader.rank ? ` · overall #${trader.rank}` : ""}
          </p>
        </div>
      </div>

      {trader.isBot && (
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }} title={BOT_BADGE_EXPLANATION}>
          {BOT_BADGE_EXPLANATION}
        </p>
      )}

      <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <div className="muted">Total value</div>
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: "-0.04em" }}>
          <Money coins={trader.totalValue} />
        </div>
        <div
          className={trader.pnl > 0 ? "up" : trader.pnl < 0 ? "down" : "muted"}
          style={{ fontWeight: 700 }}
        >
          {trader.pnl > 0 ? "+" : ""}
          <Money coins={trader.pnl} /> · {formatPct(trader.pnlPct)}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Cash <Money coins={trader.cash} /> · Shares <Money coins={trader.holdingsValue} />
        </div>
        {trader.bonusNet > 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Trading return excludes bonus cash.
          </p>
        ) : null}
      </div>

      {badges.length > 0 && (
        <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong>Trophies</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {badges.map((badge) => (
              <span key={`${badge.badgeKey}-${badge.awardedAt}`} className="chip" data-active="true">
                🏆 {badge.label}
              </span>
            ))}
          </div>
        </section>
      )}

      <VsIndexCard vsIndex={trader.vsIndex} title={trader.isBot ? "Bot vs Index" : "You vs Index"} />

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Starting XI · {trader.formation}</h2>
        <LineupPitch lineup={trader.lineup} />
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Holdings</h2>
        {trader.holdings.length === 0 ? (
          <p className="muted">No shares yet.</p>
        ) : (
          trader.holdings.map((holding) => (
            <Link
              key={holding.playerId}
              href={`/player/${holding.playerId}`}
              className="card"
              style={{
                padding: "12px 14px",
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                <strong>{holding.shortName}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {formatShares(holding.shares)} {holding.shares === 1 ? "share" : "shares"} · avg{" "}
                  <Money coins={holding.avgCost} />
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700 }}><Money coins={holding.value} /></div>
                <div
                  className={holding.pnl > 0 ? "up" : holding.pnl < 0 ? "down" : "muted"}
                  style={{ fontSize: 12 }}
                >
                  {holding.pnl > 0 ? "+" : ""}
                  <Money coins={holding.pnl} />
                </div>
              </div>
            </Link>
          ))
        )}
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Trade history</h2>
        {trader.trades.length === 0 ? (
          <p className="muted">No trades yet. This book started at {STARTING_CASH} coins with no backdated history.</p>
        ) : (
          trader.trades.map((trade) => (
            <div
              key={trade.id}
              className="card"
              style={{
                padding: "12px 14px",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <div>
                <strong>
                  {trade.side === "buy" ? "Bought" : "Sold"} {trade.shortName}
                </strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {formatShares(trade.shares)} @ <Money coins={trade.price} /> · {trade.createdAt.slice(0, 16).replace("T", " ")}
                </div>
              </div>
              <div>
                <Money coins={trade.total} />
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
