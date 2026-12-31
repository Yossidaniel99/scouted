import Link from "next/link";
import { GuestSaveBanner } from "@/components/GuestSaveBanner";
import { JoinCard } from "@/components/JoinCard";
import { UserAvatar } from "@/components/UserAvatar";
import { VsIndexCard } from "@/components/VsIndexCard";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { formatPct } from "@/lib/market";
import { formatPlayMoney, formatShares, STARTING_CASH } from "@/lib/format";
import { Money } from "@/components/Money";
import { ensureIndexHistory } from "@/lib/exchange-index";
import { getPortfolio } from "@/lib/portfolio";

export default async function PortfolioPage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Portfolio</h1>
        <p className="muted" style={{ margin: 0 }}>
          Pick a nickname to start with {formatPlayMoney(STARTING_CASH)} play-money Exchange XI value.
        </p>
        <JoinCard nextPath="/portfolio" providers={enabledOAuthProviders()} />
      </div>
    );
  }

  await ensureIndexHistory().catch(() => undefined);
  const portfolio = await getPortfolio(user.id);
  if (!portfolio) {
    return <p>Could not load this portfolio.</p>;
  }

  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <UserAvatar src={portfolio.avatarUrl} name={portfolio.displayName} size={48} />
        <div>
          <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>{portfolio.displayName}</h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            Play-money portfolio
          </p>
        </div>
      </div>
      <GuestSaveBanner show={user.isGuest} />
      <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <div className="muted">Total value</div>
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: "-0.04em" }}>
          <Money coins={portfolio.totalValue} />
        </div>
        <div
          className={portfolio.pnl > 0 ? "up" : portfolio.pnl < 0 ? "down" : "muted"}
          style={{ fontWeight: 700 }}
        >
          {portfolio.pnl > 0 ? "+" : ""}
          <Money coins={portfolio.pnl} /> · {formatPct(portfolio.pnlPct)}
        </div>
        <div className="muted" style={{ fontSize: 13 }}>
          Cash <Money coins={portfolio.cash} /> · Shares <Money coins={portfolio.holdingsValue} />
        </div>
        <Link href={`/trader/${encodeURIComponent(portfolio.nickname)}`} className="muted" style={{ fontSize: 13 }}>
          Public profile
        </Link>
      </div>

      <VsIndexCard vsIndex={portfolio.vsIndex} />

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Holdings</h2>
        {portfolio.holdings.length === 0 ? (
          <div className="card" style={{ padding: 16 }}>
            <p style={{ marginTop: 0 }}>No shares yet. Scout a prospect and take a position.</p>
            <Link href="/prospects" className="lime-btn">
              Browse prospects
            </Link>
          </div>
        ) : (
          portfolio.holdings.map((holding) => (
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
        <h2 style={{ margin: 0, fontSize: 18 }}>Recent trades</h2>
        {portfolio.trades.length === 0 ? (
          <p className="muted">No trades yet.</p>
        ) : (
          portfolio.trades.map((trade) => (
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
                  {formatShares(trade.shares)} @ <Money coins={trade.price} />
                </div>
              </div>
              <div><Money coins={trade.total} /></div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
