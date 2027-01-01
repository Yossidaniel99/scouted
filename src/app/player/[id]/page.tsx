import { latestResetNote } from "@/lib/reset-note";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { CareerValueChart } from "@/components/CareerValueChart";
import { PlayerCollectibleCard } from "@/components/PlayerCollectibleCard";
import { SharePriceChart } from "@/components/SharePriceChart";
import { TradePanel } from "@/components/TradePanel";
import { getSessionUser } from "@/lib/auth";
import { Money } from "@/components/Money";
import { formatPlayMoney, formatPct } from "@/lib/format";
import { getMergedPlayerRedirect, getPlayerDetailById } from "@/lib/market-db";
import { isVisibleLeague } from "@/lib/club-meta";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { MODEL_META, type DailyValuationResult } from "@/lib/valuation";
import { isMediaEnabled } from "@/lib/media-flag";
import { formatPlayerAge } from "@/lib/player-age";
import { getNewsFeed, newsForPlayer } from "@/lib/news";
import { getHolding } from "@/lib/portfolio";
import { getBuyLimits } from "@/lib/lineup-store";
import { postResetHistory, sharePriceChartSeries } from "@/lib/quote-change";
import { ensureRefreshLoop } from "@/lib/refresh";
import { pickAvailabilitySource } from "@/lib/availability-source";

export const dynamic = "force-dynamic";

export default async function PlayerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  ensureRefreshLoop();
  const { id } = await params;
  const canonical = await getMergedPlayerRedirect(id);
  if (canonical) permanentRedirect("/player/" + encodeURIComponent(canonical));
  const detail = await getPlayerDetailById(id);
  if (!detail) notFound();

  const { player, matchLog, priceHistory, priorSeasons, career } = detail;
  const [user, newsFeed] = await Promise.all([getSessionUser(), getNewsFeed()]);
  const holding = user ? await getHolding(user.id, player.id) : null;
  const buyLimits = user
    ? await getBuyLimits(user.id, player.id, player.price, player.positionGroup, player.shortName)
    : null;
  if (!isVisibleLeague(player.leagueId, extraLeaguesEnabled()) && !holding) notFound();
  const newsItems = newsForPlayer(newsFeed, player.id);
  const availability = pickAvailabilitySource({
    injured: player.injured,
    injuryReason: player.injuryReason,
    injuryDate: player.injuryDate,
    news: newsItems,
  });
  const showMedia = isMediaEnabled();
  const matchRows = matchLog.filter((row) => !row.sourceMissing);
  const omittedMatchRows = matchLog.length - matchRows.length;

  const season = player.season;
  const shareChart = sharePriceChartSeries(priceHistory);
  const hasHistory = shareChart.values.length >= 2;
  const liveCareer = postResetHistory(
    career.live.map((point) => ({
      date: point.date,
      price: point.value,
      origin: point.origin,
    })),
  ).map((point) => ({
    date: point.date,
    value: point.price,
    origin: point.origin,
  }));
  const breakdown =
    player.priceFactors &&
    typeof player.priceFactors === "object" &&
    "modelValue" in (player.priceFactors as Record<string, unknown>)
      ? (player.priceFactors as DailyValuationResult)
      : null;
  const playedMatches = matchLog.filter((m) => m.played);
  const last5 = playedMatches.slice(0, 5);
  const last5Goals = last5.reduce((s, m) => s + m.goals, 0);
  const last5Assists = last5.reduce((s, m) => s + m.assists, 0);
  const last5Mins = last5.reduce((s, m) => s + (m.minutes ?? 0), 0);

  return (
    <div className="player-page" style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <Link href="/market" className="tap-link muted" style={{ fontSize: 13 }}>
        ← Market
      </Link>

      {/* Header */}
      <div
        style={{
          display: "flex",
          gap: 16,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <PlayerCollectibleCard
          variant="hero"
          showMedia={showMedia}
          player={{
            name: player.name,
            shortName: player.shortName,
            initials: player.initials,
            position: player.position,
            flag: player.flag,
            nationality: player.nationality,
            club: player.club,
            clubShort: player.clubShort,
            clubColor: player.clubColor,
            clubLogoUrl: player.clubLogoUrl,
            photoUrl: player.photoUrl,
            shirtNumber: player.shirtNumber,
            modelValue: player.modelValue,
            seasonRating: player.season.rating,
            seasonMinutes: player.season.minutes,
            seasonGoals: player.season.goals,
            seasonAssists: player.season.assists,
            recentAvgRating: player.recentAvgRating,
            recentGamesCount: player.recentGamesCount,
            recentMinutes: player.recentMinutes,
          }}
        />
        <div style={{ minWidth: 0, flex: "1 1 180px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, letterSpacing: "-0.04em", fontSize: 28 }}>
              {player.name}
            </h1>
            {!player.active && (
              <span
                className="chip"
                style={{ fontSize: 11, color: "var(--gold)", borderColor: "#4a3e1f" }}
              >
                Inactive · sell only
              </span>
            )}
          </div>
          <div
            className="muted"
            style={{
              marginTop: 4,
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
              fontSize: 14,
            }}
          >
            {showMedia && player.clubLogoUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={player.clubLogoUrl}
                alt=""
                width={18}
                height={18}
                style={{ width: 18, height: 18, objectFit: "contain" }}
              />
            )}
            <span>{player.club}</span>
            <span>·</span>
            <span>{player.league}</span>
            <span>·</span>
            <span>{player.position}</span>
            {player.shirtNumber != null && (
              <>
                <span>·</span>
                <span>#{player.shirtNumber}</span>
              </>
            )}
            <span>·</span>
            <span>{formatPlayerAge(player.age)}</span>
            {(player.flag || player.nationality) && (
              <>
                <span>·</span>
                <span>
                  {player.flag ? `${player.flag} ` : ""}
                  {player.nationality ?? ""}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Price card */}
      <div className="card" style={{ padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div className="muted" style={{ fontSize: 13 }}>
              Share price · play money
            </div>
            <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.04em" }}>
              {player.priceValued ? <Money coins={player.price} /> : "Valuation coming soon"}
            </div>
          </div>
          {player.priceValued && (
            <div style={{ textAlign: "right" }}>
              <div
                className={player.changePct >= 0 ? "up" : "down"}
                style={{ fontWeight: 800 }}
              >
                {formatPct(player.changePct)} today
              </div>
              <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                {formatPct(player.weekChangePct)} this week
              </div>
            </div>
          )}
        </div>
        {hasHistory ? (
          <div style={{ marginTop: 12 }}>
            <SharePriceChart
              dates={shareChart.dates}
              values={shareChart.values}
              origins={shareChart.origins}
              reconstructionUntil={shareChart.reconstructionUntil}
            />
          </div>
        ) : (
          <p className="muted" style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.45 }}>
            Opening placeholder price while the public valuation model is being finalized.
            Season stats, ratings, and match log below update as matches finish.
          </p>
        )}
        {(() => {
          const note = latestResetNote(priceHistory);
          if (!note) return null;
          return (
            <p className="muted" style={{ margin: "10px 0 0", fontSize: 12, lineHeight: 1.45 }}>
              {note.date} · {note.kind === "realignment" ? "One-time realignment to the Exchange XI model target" : "One-time reset to Exchange XI model target"}: {formatPlayMoney(note.previousPrice)} → {formatPlayMoney(note.newPrice)}. Daily % ignores this change.
              Pre-launch days on the share-price chart are a model reconstruction on the current formula, not trades. Earlier published prices from a previous model stay in history and are not plotted.
            </p>
          );
        })()}
      </div>

      <div className="xi-sticky-trade">
        <a href="#trade-panel" className="lime-btn">Buy</a>
        <a href="#trade-panel" className="ghost-btn">Sell</a>
      </div>

      {/* Trade panel */}
      <TradePanel
        playerId={player.id}
        playerName={player.shortName}
        price={player.price}
        signedIn={Boolean(user)}
        cash={user?.cash ?? 0}
        sharesOwned={holding?.shares ?? 0}
        active={player.active}
        priceValued={player.priceValued}
        maxBuyCoins={buyLimits?.maxCoins}
        buyBlockReason={buyLimits?.slotReason ?? null}
      />

      <CareerValueChart
        estimates={career.estimates}
        live={liveCareer}
        transfers={career.transfers}
        asOf={priceHistory[priceHistory.length - 1]?.date ?? new Date().toISOString().slice(0, 10)}
        backfillStatus={career.backfillStatus}
      />

      {/* Valuation Breakdown */}
      {breakdown && (
        <details className="card" style={{ padding: 16 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700, minHeight: 44, display: "flex", alignItems: "center" }}>
            How is this priced?
          </summary>
          <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
              gap: 8,
            }}
          >
            <StatTile label="Exchange XI Value (V)" value={formatPlayMoney(breakdown.modelValue)} />
            <StatTile
              label="Form P(form)"
              value={`${breakdown.formFactor.toFixed(3)}× (${formatPct(breakdown.formDetail.deltaPct)})`}
            />
            <StatTile
              label="News N(news)"
              value={`${breakdown.newsFactor.toFixed(3)}× (${formatPct(breakdown.newsDetail.deltaPct)})`}
            />
            <StatTile label="Model Target (T)" value={formatPlayMoney(breakdown.targetPrice)} />
          </div>
          <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
            Model {breakdown.modelVersion} · T = V × P(form) × N(news) ·{" "}
            {breakdown.dailyGapFraction == null ? "from the next daily price update, " : ""}
            daily price closes {Math.round((breakdown.dailyGapFraction ?? MODEL_META.dailyGapFraction) * 100)}% of the
            remaining gap to T (and snaps to T when under {MODEL_META.dailySnapGapPct}% remains), capped at
            ±{MODEL_META.dailyMoveCapPct}%/day{breakdown.capped ? " (cap applied today)" : ""}.
            No demand factor, no simulated drift.
          </div>
          </div>
        </details>
      )}

      {/* Availability: most recent dated stored source */}
      {player.injured && availability && (
        <div
          className="card"
          style={{
            padding: 14,
            borderColor: availability.kind === "injury" ? "rgba(255, 92, 92, 0.35)" : "var(--line)",
            background: availability.kind === "injury" ? "rgba(255, 92, 92, 0.06)" : undefined,
          }}
        >
          <strong style={{ color: availability.kind === "injury" ? "#ff7b7b" : "var(--text)" }}>
            {availability.kind === "injury" ? "Injury / availability report" : "Latest sourced update"}
          </strong>
          <div style={{ marginTop: 4, fontSize: 14 }}>
            {availability.url ? (
              <a href={availability.url} target="_blank" rel="noreferrer">
                {availability.label}
              </a>
            ) : (
              availability.label
            )}
          </div>
          {availability.date ? (
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              Source date {availability.date}
            </div>
          ) : null}
        </div>
      )}

      {(() => {
        const factors = player.priceFactors && typeof player.priceFactors === "object"
          ? (player.priceFactors as Record<string, unknown>)
          : null;
        const availability = factors?.availabilityModel && typeof factors.availabilityModel === "object"
          ? (factors.availabilityModel as {
              unavailable?: boolean;
              reason?: string | null;
              fee?: {
                fee: number;
                date: string;
                reportedFee?: number;
                rightsPct?: number;
                adjustedFee: number;
                weight: number;
                reported: boolean;
                sourceName: string | null;
                sourceUrl: string | null;
                sourceDate: string | null;
                fromTeam: string | null;
                toTeam: string | null;
              } | null;
            })
          : null;
        if (!availability) return null;
        const fee = availability.fee;
        if (!availability.reason && !fee) return null;
        return (
          <div className="card" style={{ padding: 14, display: "grid", gap: 6 }}>
            {availability.reason ? (
              <p style={{ margin: 0, fontSize: 14 }}>{availability.reason}</p>
            ) : null}
            {fee ? (
              <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
                Transfer fee anchor: {fee.date} {fee.fromTeam ?? "Unknown"} → {fee.toTeam ?? "Unknown"} · {fee.rightsPct != null && fee.rightsPct < 100 && fee.reportedFee != null
                  ? formatPlayMoney(fee.reportedFee) + " for " + Number(fee.rightsPct) + "% of economic rights (implied 100%: " + formatPlayMoney(fee.fee) + ")"
                  : formatPlayMoney(fee.fee)}
                {fee.reported ? " · reported fee" : ""}
                {fee.reported && fee.sourceUrl ? (
                  <>
                    {" · "}
                    <a href={fee.sourceUrl} target="_blank" rel="noopener noreferrer">{fee.sourceName ?? "source"}</a>
                    {fee.sourceDate ? " (" + fee.sourceDate + ")" : ""}
                  </>
                ) : null}
                {" · blended weight " + Math.round(fee.weight * 100) + "%"}
              </p>
            ) : null}
          </div>
        );
      })()}

      {/* Rich Season Stats */}
      <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <strong>Current season stats</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            Current season
          </span>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))",
            gap: 10,
          }}
        >
          <StatTile label="Appearances" value={String(season.appearances)} />
          <StatTile label="Lineups" value={season.lineups == null ? "—" : String(season.lineups)} />
          <StatTile label="Minutes" value={season.minutes.toLocaleString()} />
          <StatTile
            label="Season Rating"
            value={season.rating != null ? season.rating.toFixed(2) : "—"}
          />
          <StatTile label="Goals" value={String(season.goals)} />
          <StatTile label="Assists" value={String(season.assists)} />
          <StatTile label="Yellow Cards" value={String(season.yellowCards)} />
          <StatTile label="Red Cards" value={String(season.redCards)} />
        </div>

        {last5.length > 0 && (
          <div
            style={{
              paddingTop: 10,
              borderTop: "1px solid rgba(255,255,255,0.08)",
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              fontSize: 13,
            }}
          >
            <span>
              <strong>Recent form ({last5.length} match{last5.length === 1 ? "" : "es"}):</strong>{" "}
              {player.recentAvgRating != null
                ? `${player.recentAvgRating.toFixed(2)} avg rating`
                : "No rating yet"}
            </span>
            <span className="muted">
              {last5Mins}&apos; · {last5Goals}G · {last5Assists}A
            </span>
          </div>
        )}
      </div>

      {priorSeasons.length > 0 && (
        <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
            <strong>Previous Seasons</strong>
            <span className="muted" style={{ fontSize: 12 }}>
              Domestic league
            </span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, minWidth: 420 }}>
              <thead>
                <tr className="muted" style={{ textAlign: "left", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                  <th style={{ padding: "6px 6px 8px 0" }}>Season</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>Apps</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>Min</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>Rating</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>G</th>
                  <th style={{ padding: "6px 6px 8px 0", textAlign: "right" }}>A</th>
                </tr>
              </thead>
              <tbody>
                {priorSeasons.map((row) => (
                  <tr key={row.season} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ padding: "7px 6px 7px 0" }}>{row.season}/{String(row.season + 1).slice(2)}</td>
                    <td style={{ padding: "7px 6px", textAlign: "right" }}>{row.appearances}</td>
                    <td style={{ padding: "7px 6px", textAlign: "right" }}>{row.minutes.toLocaleString()}</td>
                    <td style={{ padding: "7px 6px", textAlign: "right" }}>{row.rating != null ? row.rating.toFixed(2) : "—"}</td>
                    <td style={{ padding: "7px 6px", textAlign: "right" }}>{row.goals}</td>
                    <td style={{ padding: "7px 6px 7px 0", textAlign: "right" }}>{row.assists}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Per-Match Log */}
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <strong>Match Log</strong>
          <span className="muted" style={{ fontSize: 12 }}>
            {matchRows.length > 0
              ? `Last ${matchRows.length} fixture${matchRows.length === 1 ? "" : "s"}`
              : "Match log"}
          </span>
        </div>

        {matchRows.length === 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            No finished fixture stats cached for this player yet.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 13,
                minWidth: 520,
              }}
            >
              <thead>
                <tr className="muted" style={{ textAlign: "left", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                  <th style={{ padding: "6px 6px 8px 0" }}>Date</th>
                  <th style={{ padding: "6px 6px 8px" }}>Fixture</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>Min</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>G</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>A</th>
                  <th style={{ padding: "6px 6px 8px", textAlign: "right" }}>Cards</th>
                  <th style={{ padding: "6px 0 8px 6px", textAlign: "right" }}>Rating</th>
                </tr>
              </thead>
              <tbody>
                {matchRows.map((m) => (
                  <tr
                    key={m.apiFixtureId}
                    style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}
                  >
                    <td className="muted" style={{ padding: "8px 6px 8px 0", whiteSpace: "nowrap" }}>
                      {m.matchDate}
                    </td>
                    <td style={{ padding: "8px 6px" }}>{m.fixtureLabel}</td>
                    <td style={{ padding: "8px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                      {m.played && m.minutes != null ? (
                        `${m.minutes}'`
                      ) : (
                        <span className="muted">Did not play</span>
                      )}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "right" }}>
                      {m.played ? m.goals : "—"}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "right" }}>
                      {m.played ? m.assists : "—"}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                      {m.played && (m.yellowCards > 0 || m.redCards > 0)
                        ? `${m.yellowCards > 0 ? `🟨${m.yellowCards}` : ""}${m.redCards > 0 ? `🟥${m.redCards}` : ""}`
                        : "—"}
                    </td>
                    <td
                      style={{
                        padding: "8px 0 8px 6px",
                        textAlign: "right",
                        fontWeight: m.rating != null ? 700 : 400,
                        color:
                          m.rating != null && m.rating >= 7.5
                            ? "var(--lime)"
                            : undefined,
                      }}
                    >
                      {m.rating != null ? m.rating.toFixed(1) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {omittedMatchRows > 0 ? (
          <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
            {omittedMatchRows} club fixture{omittedMatchRows === 1 ? "" : "s"} omitted because the stored source had no player entry.
          </p>
        ) : null}
      </div>

      {/* Sourced news (if any) */}
      {newsItems.length > 0 && (
        <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
          <strong>Sourced News</strong>
          {newsItems.slice(0, 6).map((item) => (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noreferrer"
              style={{ display: "grid", gap: 2 }}
            >
              <span style={{ fontWeight: 600 }}>{item.headline}</span>
              <span className="muted" style={{ fontSize: 12 }}>
                {item.source} · {item.publishedAt.slice(0, 10)}
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 10,
        background: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <div className="muted" style={{ fontSize: 11 }}>
        {label}
      </div>
      <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>{value}</div>
    </div>
  );
}
