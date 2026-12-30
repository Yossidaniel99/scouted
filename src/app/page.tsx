import Link from "next/link";
import { JoinCard } from "@/components/JoinCard";
import { LiveDataNote } from "@/components/LiveDataNote";
import { QuoteRow } from "@/components/QuoteRow";
import { getSessionUser } from "@/lib/auth";
import {
  biggestMovers,
  formatCoins,
  formatUpdated,
  getMarket,
  toQuoteCard,
  todaysTape,
  topProspects,
} from "@/lib/market";

export default async function HomePage() {
  const user = await getSessionUser();
  const market = await getMarket();
  const prospects = topProspects(market, 4);
  const movers = biggestMovers(market, 4);
  const tape = todaysTape(market, 4);

  return (
    <div style={{ display: "grid", gap: 22, paddingTop: 12 }}>
      <section style={{ display: "grid", gap: 14 }}>
        <p
          className="chip"
          style={{ width: "fit-content", color: "var(--lime)", borderColor: "#314016" }}
        >
          Free simulation · play money only
        </p>
        <LiveDataNote show={market.liveDataLoading} />
        <h1
          style={{
            margin: 0,
            fontSize: "clamp(34px, 9vw, 56px)",
            lineHeight: 0.95,
            letterSpacing: "-0.05em",
          }}
        >
          The stock market for soccer players.
        </h1>
        <p className="muted" style={{ margin: 0, fontSize: 17, lineHeight: 1.45 }}>
          Buy shares in stars and young prospects. Daily prices mix labelled
          simulated drift with sourced match facts, and with injuries, ratings, or
          news only when a live source returns them.
        </p>
        {user ? (
          <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
            <div>
              Welcome back, <strong>{user.nickname}</strong>
            </div>
            <div className="muted">Cash {formatCoins(user.cash)} coins</div>
            <Link href="/market" className="lime-btn">
              Open the market
            </Link>
          </div>
        ) : (
          <JoinCard />
        )}
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <SectionHead title="Today's sourced tape" href="/market" />
        <div className="card" style={{ padding: 14, display: "grid", gap: 12 }}>
          {tape.length === 0 ? (
            <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
              No sourced match, injury, rating, or news item is attached to a player
              today. Prices still move on labelled simulated market drift.
            </p>
          ) : (
            tape.map((quote) => {
              const lead =
                quote.factors.find((factor) => factor.kind !== "simulated") ??
                quote.factors[0];
              return (
                <Link key={quote.player.id} href={`/player/${quote.player.id}`}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                    <div>
                      <strong>{lead.label}</strong>
                      <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
                        {quote.player.shortName} · {lead.source}
                      </div>
                    </div>
                    <span className={quote.changePct >= 0 ? "up" : "down"} style={{ fontWeight: 700 }}>
                      {quote.changePct >= 0 ? "+" : ""}
                      {quote.changePct.toFixed(2)}% today
                    </span>
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <SectionHead title="Top prospects" href="/prospects" />
        <div style={{ display: "grid", gap: 8 }}>
          {prospects.map((quote) => (
            <QuoteRow key={quote.player.id} quote={toQuoteCard(quote)} />
          ))}
        </div>
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <SectionHead title="Biggest movers today" href="/market" />
        <div style={{ display: "grid", gap: 8 }}>
          {movers.map((quote) => (
            <QuoteRow key={quote.player.id} quote={toQuoteCard(quote)} />
          ))}
        </div>
      </section>

      <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, margin: "8px 0 0" }}>
        Exchange XI is a free game. Share prices are a play-money simulation. Estimated
        market values are model inputs, not official transfer figures. TheSportsDB
        last updated {formatUpdated(market.sources.sportsDbUpdatedAt)}. News last
        updated {formatUpdated(market.sources.newsUpdatedAt)} from{" "}
        {market.sources.newsSources.join(", ")}.{" "}
        {market.sources.apiFootballStatus} No real money, payments, or ownership of
        any player.
      </p>
    </div>
  );
}

function SectionHead({ title, href }: { title: string; href: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
      <h2 style={{ margin: 0, fontSize: 18, letterSpacing: "-0.03em" }}>{title}</h2>
      <Link href={href} className="muted" style={{ fontSize: 13 }}>
        See all
      </Link>
    </div>
  );
}
