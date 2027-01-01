import Link from "next/link";
import { FormationSwitch } from "@/components/FormationSwitch";
import { GuestSaveBanner } from "@/components/GuestSaveBanner";
import { JoinCard } from "@/components/JoinCard";
import { LineupPitch } from "@/components/LineupPitch";
import { UserAvatar } from "@/components/UserAvatar";
import { VsIndexCard } from "@/components/VsIndexCard";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { formatPct } from "@/lib/market";
import { formatPlayMoney, formatShareQuantity, STARTING_CASH } from "@/lib/format";
import { Money } from "@/components/Money";
import { getPortfolio } from "@/lib/portfolio";
import { SeasonResultBanner } from "@/components/SeasonResultBanner";
import { readUnseenSeasonResult } from "@/lib/seasons";
import { RecommendationStrip } from "@/components/RecommendationBoard";
import { readRecommendationBoard } from "@/lib/recommendations";
import { TrophyCabinet } from "@/components/TrophyCabinet";
import { evaluateAchievementsForRequest } from "@/lib/achievements";

export default async function PortfolioPage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Starting XI</h1>
        <p className="muted" style={{ margin: 0 }}>
          Pick a nickname to start with {formatPlayMoney(STARTING_CASH)} play-money Exchange XI value.
        </p>
        <JoinCard nextPath="/portfolio" providers={enabledOAuthProviders()} />
      </div>
    );
  }

  const portfolio = await getPortfolio(user.id);
  if (!portfolio) {
    return <p>Could not load this portfolio.</p>;
  }

  const filled = portfolio.holdings.length;
  const unseen = await readUnseenSeasonResult(user.id).catch(() => null);
  const recommendations = await readRecommendationBoard(user.id);
  const trophies = await evaluateAchievementsForRequest(user.id);

  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      {unseen && (
        <SeasonResultBanner
          seasonId={unseen.id}
          kind={unseen.kind}
          periodKey={unseen.periodKey}
          startsAt={unseen.startsAt}
        />
      )}
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <UserAvatar src={portfolio.avatarUrl} name={portfolio.displayName} size={48} />
        <div>
          <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>{portfolio.displayName}</h1>
          <p className="muted" style={{ margin: "6px 0 0" }}>
            Starting XI · {filled}/15 football players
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
        {portfolio.bonusNet > 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Trading return excludes <Money coins={portfolio.bonusNet} /> bonus cash.
          </p>
        ) : null}
        <Link href={`/trader/${encodeURIComponent(portfolio.nickname)}`} className="muted" style={{ fontSize: 13 }}>
          Public profile
        </Link>
      </div>

      <section className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Formation</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            Max 20% per football player
          </span>
        </div>
        <FormationSwitch formation={portfolio.formation} />
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Fill 11 pitch slots by position plus 4 bench places. A football player needs an open
          slot of his position, or a bench place. Empty slots open the market filtered to that
          position.
        </p>
      </section>

      <LineupPitch lineup={portfolio.lineup} scoutEmpty />
      <RecommendationStrip board={recommendations} signedIn />

      <VsIndexCard vsIndex={portfolio.vsIndex} />
      <TrophyCabinet initial={trophies} />

      {portfolio.holdings.length > 0 && (
        <section style={{ display: "grid", gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Squad list</h2>
          {portfolio.holdings.map((holding) => (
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
                  {holding.position} · {formatShareQuantity(holding.shares)} · avg{" "}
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
          ))}
        </section>
      )}

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Recent trades</h2>
        {portfolio.trades.length === 0 ? (
          <p className="muted">No trades yet. Scout a football player and take a place in your XI.</p>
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
                  {formatShareQuantity(trade.shares)} @ <Money coins={trade.price} />
                  {" · "}
                  {new Date(trade.createdAt).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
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
