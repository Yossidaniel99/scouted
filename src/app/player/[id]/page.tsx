import Link from "next/link";
import { notFound } from "next/navigation";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { PriceChart } from "@/components/Sparkline";
import { TradePanel } from "@/components/TradePanel";
import { getSessionUser } from "@/lib/auth";
import {
  eventsForPlayer,
  gamesForPlayer,
  injuryForPlayer,
} from "@/lib/football";
import {
  formatCoins,
  formatPct,
  formatUpdated,
  getMarket,
} from "@/lib/market";
import { clubLabel, PLAYER_BY_ID } from "@/lib/players";
import { getHolding } from "@/lib/portfolio";

export default async function PlayerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const player = PLAYER_BY_ID.get(id);
  if (!player) notFound();

  const market = await getMarket();
  const quote = market.byId[player.id];
  const user = await getSessionUser();
  const holding = user ? await getHolding(user.id, player.id) : null;
  const history = quote.history.slice(-90);
  const recent = [...quote.history].reverse().slice(0, 6);
  const games = gamesForPlayer(market.football, player.id);
  const injury = injuryForPlayer(market.football, player.id);
  const events = eventsForPlayer(market.football, player.id);
  const clubMatch = market.football.clubMatches[player.id];
  const latestRating = games.find((game) => game.rating != null)?.rating ?? null;

  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <Link href="/market" className="muted" style={{ fontSize: 13 }}>
        ← Market
      </Link>
      <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
        <PlayerAvatar player={player} size={64} />
        <div>
          <h1 style={{ margin: 0, letterSpacing: "-0.04em", fontSize: 28 }}>
            {player.name}
          </h1>
          <div className="muted" style={{ marginTop: 4 }}>
            {player.flag} {player.nation} · {clubLabel(player)} · {player.position} ·{" "}
            {quote.age}y
          </div>
        </div>
      </div>

      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div className="muted" style={{ fontSize: 13 }}>
              Share price
            </div>
            <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.04em" }}>
              {formatCoins(quote.price)}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className={quote.changePct >= 0 ? "up" : "down"} style={{ fontWeight: 800 }}>
              {formatPct(quote.changePct)} today
            </div>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              {formatPct(quote.weekChangePct)} this week
            </div>
          </div>
        </div>
        <div style={{ marginTop: 12 }}>
          <PriceChart
            values={history.map((point) => point.price)}
            labels={[history[0]?.date ?? "", history[history.length - 1]?.date ?? ""]}
          />
        </div>
        <p className="muted" style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.45 }}>
          Chart days before today use simulated market drift unless a sourced match or
          news item is cached for that date.
        </p>
      </div>

      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Why the price moved</strong>
        {quote.factors.map((factor) => (
          <div key={`${factor.kind}:${factor.label}:${factor.source}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <div style={{ fontWeight: 600 }}>{factor.label}</div>
              <div className={factor.impactPct >= 0 ? "up" : "down"}>
                {formatPct(factor.impactPct)}
              </div>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2, lineHeight: 1.45 }}>
              {factor.detail} · {factor.source}
              {factor.date ? ` · ${factor.date}` : ""}
              {factor.sourceUrl ? (
                <>
                  {" · "}
                  <a href={factor.sourceUrl} target="_blank" rel="noreferrer">
                    source
                  </a>
                </>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, 1fr)",
          gap: 8,
        }}
      >
        <Stat label="Estimated value" value={`€${player.marketValueM}m`} />
        <Stat label="Potential (model)" value={`${player.potential}`} />
        <Stat
          label="Latest rating"
          value={latestRating == null ? "—" : latestRating.toFixed(1)}
        />
        <Stat label="Born" value={player.birthDate} />
        <Stat label="League" value={player.league} />
        <Stat label="Role" value={player.prospect ? "Prospect" : "Established"} />
      </div>

      <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
        {player.blurb} Identity checked as of 30 Dec 2026. Market value and potential
        are model estimates, not official figures.
      </p>

      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Injury and suspension</strong>
        {!market.football.apiFootballKeyPresent ? (
          <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
            Waiting on an API-Football key. Exchange XI does not invent fitness claims.
          </p>
        ) : injury ? (
          <>
            <div>
              {injury.type}: {injury.reason}
            </div>
            <div className="muted" style={{ fontSize: 12 }}>
              {injury.source}
              {injury.date ? ` · ${injury.date}` : ""}
              {injury.fixture ? ` · fixture ${injury.fixture}` : ""}
            </div>
          </>
        ) : !market.football.fetchedAt ? (
          <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
            Live injury data is loading. Exchange XI does not invent fitness claims.
          </p>
        ) : (
          <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
            {market.football.apiFootballStatus}. No current injury or suspension was
            returned for this player.
          </p>
        )}
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Recent games</h2>
        {!market.football.apiFootballKeyPresent ? (
          <div className="card" style={{ padding: 16 }}>
            <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
              Per-game ratings need an API-Football key. Until then, Exchange XI only
              lists match facts TheSportsDB actually returned.
            </p>
          </div>
        ) : !market.football.fetchedAt ? (
          <div className="card" style={{ padding: 16 }}>
            <p className="muted" style={{ margin: 0 }}>
              Live match ratings are loading.
            </p>
          </div>
        ) : games.length === 0 ? (
          <div className="card" style={{ padding: 16 }}>
            <p className="muted" style={{ margin: 0 }}>
              API-Football returned no recent rated games for this player.
            </p>
          </div>
        ) : (
          games.map((game) => {
            const didNotPlay =
              game.played === false ||
              game.minutes === 0 ||
              (game.minutes == null && game.rating == null);
            return (
              <div key={game.fixtureId} className="card" style={{ padding: "12px 14px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <strong>{game.fixture ?? `vs ${game.opponent}`}</strong>
                  <span>
                    {didNotPlay
                      ? "Did not play"
                      : game.rating == null
                        ? "No rating"
                        : game.rating.toFixed(1)}
                  </span>
                </div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {game.date} · {game.competition} · vs {game.opponent}
                  {didNotPlay
                    ? game.listed === false
                      ? " · not in the API-Football match squad"
                      : " · no minutes recorded"
                    : ` · ${game.minutes ?? "—"} min · ${game.goals ?? 0} G · ${game.assists ?? 0} A`}{" "}
                  · {game.source}
                </div>
              </div>
            );
          })
        )}
        {clubMatch ? (
          <div className="card" style={{ padding: "12px 14px" }}>
            <div style={{ fontWeight: 600 }}>Club match listed by TheSportsDB</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4, lineHeight: 1.45 }}>
              {clubMatch.date} · {clubMatch.name}
              {clubMatch.homeScore != null && clubMatch.awayScore != null
                ? ` · ${clubMatch.homeScore}-${clubMatch.awayScore}`
                : ""}
              . This is the club result, not a claim that {player.shortName} played.
              {" "}
              <a href={clubMatch.sourceUrl} target="_blank" rel="noreferrer">
                TheSportsDB
              </a>
            </div>
          </div>
        ) : null}
        {events.length > 0
          ? events.slice(0, 4).map((event) => (
              <div
                key={`${event.eventId}:${event.kind}:${event.detail}`}
                className="card"
                style={{ padding: "12px 14px" }}
              >
                <div style={{ fontWeight: 600 }}>{event.detail}</div>
                <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  {event.date} · {event.source} ·{" "}
                  <a href={event.sourceUrl} target="_blank" rel="noreferrer">
                    timeline
                  </a>
                </div>
              </div>
            ))
          : null}
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Published news</h2>
        {quote.news.length === 0 ? (
          <div className="card" style={{ padding: 16 }}>
            <p className="muted" style={{ margin: 0, lineHeight: 1.45 }}>
              No matching headlines from BBC Sport, The Guardian, or ESPN in the
              current feeds.
            </p>
          </div>
        ) : (
          quote.news.slice(0, 6).map((item) => (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="card"
              style={{ padding: "12px 14px", display: "grid", gap: 4 }}
            >
              <strong>{item.headline}</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {item.source} · {item.publishedAt.slice(0, 10)}
                {item.impactPct !== 0
                  ? ` · price ${formatPct(item.impactPct)} from headline wording`
                  : " · no price adjustment"}
              </span>
            </a>
          ))
        )}
      </section>

      <TradePanel
        playerId={player.id}
        price={quote.price}
        cash={user?.cash ?? 0}
        owned={holding?.shares ?? 0}
        signedIn={Boolean(user)}
      />

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Recent tape</h2>
        {recent.map((point) => {
          const lead =
            point.factors.find((factor) => factor.kind !== "simulated") ??
            point.factors[0];
          return (
            <div
              key={point.date}
              className="card"
              style={{
                padding: "12px 14px",
                display: "flex",
                justifyContent: "space-between",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{lead.label}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {point.date} · {lead.source}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div>{formatCoins(point.price)}</div>
                <div className={point.changePct >= 0 ? "up" : "down"} style={{ fontSize: 12 }}>
                  {formatPct(point.changePct)}
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>
        Data: TheSportsDB last updated {formatUpdated(market.sources.sportsDbUpdatedAt)}.
        News from {market.sources.newsSources.join(", ")} last updated{" "}
        {formatUpdated(market.sources.newsUpdatedAt)}.         {market.sources.apiFootballStatus}
        {market.football.notes.some((note) => note.includes("429"))
          ? " Some match lookups were temporarily unavailable, so those facts were left blank."
          : ""}
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card" style={{ padding: 12 }}>
      <div className="muted" style={{ fontSize: 12 }}>
        {label}
      </div>
      <div style={{ fontWeight: 700, marginTop: 4 }}>{value}</div>
    </div>
  );
}
