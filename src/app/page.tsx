import Link from "next/link";
import { GuestSaveBanner } from "@/components/GuestSaveBanner";
import { JoinCard } from "@/components/JoinCard";
import { LiveDataNote } from "@/components/LiveDataNote";
import { QuoteRow } from "@/components/QuoteRow";
import { UserAvatar } from "@/components/UserAvatar";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { Money } from "@/components/Money";
import { formatDataUpdatedAt } from "@/lib/market";
import { getHomeHighlights } from "@/lib/market-db";
import { RecommendationStrip } from "@/components/RecommendationBoard";
import { readRecommendationBoard } from "@/lib/recommendations";
import { isMediaEnabled } from "@/lib/media-flag";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { universeLabel } from "@/lib/club-meta";
import { ensureRefreshLoop } from "@/lib/refresh";
import { readRefreshState } from "@/lib/refresh-state";
import { TodayHome } from "@/components/TodayHome";
import { readTodayHome } from "@/lib/today-home";
import { recordAnalyticsEvent } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  ensureRefreshLoop();
  const user = await getSessionUser();
  const [highlights, refreshState, recommendations] = await Promise.all([
    getHomeHighlights(),
    readRefreshState(),
    readRecommendationBoard(user?.id ?? null),
  ]);
  const showMedia = isMediaEnabled();
  const providers = enabledOAuthProviders();
  const today = user ? await readTodayHome(user.id).catch(() => null) : null;
  await recordAnalyticsEvent({
    kind: user ? "return_visit" : "landing",
    userId: user?.id ?? null,
    path: "/",
  }).catch(() => undefined);

  return (
    <div style={{ display: "grid", gap: 22, paddingTop: 12 }}>
      <section style={{ display: "grid", gap: 14 }}>
        <p
          className="chip"
          style={{ width: "fit-content", color: "var(--lime)", borderColor: "#314016" }}
        >
          Free simulation · play money only · {highlights.totalActive.toLocaleString()} players
        </p>
        <LiveDataNote show={highlights.totalActive <= 48 && !refreshState.lastSuccessAt} />
        <h1
          style={{
            margin: 0,
            fontSize: "clamp(34px, 9vw, 56px)",
            lineHeight: 0.95,
            letterSpacing: "-0.05em",
          }}
        >
          The stock market for football players.
        </h1>
        <p className="muted" style={{ margin: 0, fontSize: 17, lineHeight: 1.45 }}>
          Track every squad player across {universeLabel(extraLeaguesEnabled())} with live
          match ratings, stats, and injury reports. Trade play-money
          shares against the house. Prices are Exchange XI value in play-money euros.
        </p>
        {user ? (
          <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <UserAvatar src={user.avatarUrl} name={user.displayName} size={40} />
              <div>
                Welcome back, <strong>{user.displayName}</strong>
              </div>
            </div>
            <div className="muted">
              Portfolio <Money coins={user.portfolioValue || user.cash} />
              {" · "}
              {user.dayChangePct > 0 ? "+" : ""}
              {user.dayChangePct.toFixed(2)}% today
            </div>
            <GuestSaveBanner show={user.isGuest} />
            {today ? <TodayHome today={today} /> : null}
            <Link href="/scout" className="lime-btn">
              Daily scout
            </Link>
            <Link href="/market" className="ghost-btn">
              Open the market
            </Link>
          </div>
        ) : (
          <JoinCard providers={providers} />
        )}
      </section>

      <RecommendationStrip board={recommendations} signedIn={Boolean(user)} />

      {highlights.topRated.length > 0 && (
        <section style={{ display: "grid", gap: 10 }}>
          <SectionHead title="Top rated (recent form)" href="/market?sort=rating_desc" />
          <div style={{ display: "grid", gap: 8 }}>
            {highlights.topRated.map((quote) => (
              <QuoteRow key={quote.id} quote={quote} showMedia={showMedia} />
            ))}
          </div>
        </section>
      )}

      <section style={{ display: "grid", gap: 10 }}>
        <SectionHead title="U23 Prospects" href="/prospects" />
        <div style={{ display: "grid", gap: 8 }}>
          {highlights.u23.map((quote) => (
            <QuoteRow key={quote.id} quote={quote} showMedia={showMedia} />
          ))}
        </div>
      </section>

      <section style={{ display: "grid", gap: 10 }}>
        <SectionHead title="Hot this week" href="/market?tab=hot" />
        <div style={{ display: "grid", gap: 8 }}>
          {highlights.hot.map((quote) => (
            <QuoteRow key={quote.id} quote={quote} showMedia={showMedia} />
          ))}
        </div>
      </section>

      {highlights.movers.length > 0 && (
        <section style={{ display: "grid", gap: 10 }}>
          <SectionHead title="Biggest movers today" href="/market?tab=movers" />
          <div style={{ display: "grid", gap: 8 }}>
            {highlights.movers.map((quote) => (
              <QuoteRow key={quote.id} quote={quote} showMedia={showMedia} />
            ))}
          </div>
        </section>
      )}

      <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, margin: "8px 0 0" }}>
        Exchange XI is a free play-money simulation. No real money, payments, or
        ownership of any player. Displayed prices are Exchange XI value, not official
        transfer fees. Last updated {formatDataUpdatedAt(refreshState.lastSuccessAt)}.
      </p>
    </div>
  );
}

function SectionHead({ title, href }: { title: string; href: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
      <h2 style={{ margin: 0, fontSize: 18, letterSpacing: "-0.03em" }}>{title}</h2>
      <Link href={href} className="tap-link muted" style={{ fontSize: 13 }}>
        See all
      </Link>
    </div>
  );
}
