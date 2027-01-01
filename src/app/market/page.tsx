import { FirstSessionGuide } from "@/components/FirstSessionGuide";
import { MarketStrip } from "@/components/MarketStrip";
import { LiveDataNote } from "@/components/LiveDataNote";
import { MarketBrowser } from "@/components/MarketBrowser";
import { RecommendationBoardView } from "@/components/RecommendationBoard";
import { getSessionUser } from "@/lib/auth";
import { readRecommendationBoard } from "@/lib/recommendations";
import { universeLabel, visibleLeagues, type PositionGroup } from "@/lib/club-meta";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { formatDataUpdatedAt } from "@/lib/market";
import {
  queryMarketPlayers,
  type AgeFilter,
  type MarketSort,
  type MarketTab,
} from "@/lib/market-db";
import { isMediaEnabled } from "@/lib/media-flag";
import { readIndexSnapshot } from "@/lib/exchange-index";
import { ensureRefreshLoop } from "@/lib/refresh";
import { readRefreshState } from "@/lib/refresh-state";
import { readYesterdayBestCall } from "@/lib/yesterday-best-call";
import { readStarterPicks, userTradeCount } from "@/lib/starter-picks";

export const dynamic = "force-dynamic";

type RawSearchParams = Record<string, string | string[] | undefined>;

function first(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] ?? "") : (val ?? "");
}

function parseTab(raw: string): MarketTab {
  return raw === "hot" || raw === "u23" || raw === "movers" || raw === "foryou" ? raw : "all";
}

function parsePos(raw: string): PositionGroup | "ALL" {
  return raw === "GK" || raw === "DF" || raw === "MF" || raw === "FW" ? raw : "ALL";
}

function parseAge(raw: string): AgeFilter {
  return raw === "u21" || raw === "u23" || raw === "24-27" || raw === "28+"
    ? raw
    : "all";
}

function parseSort(raw: string): MarketSort {
  return raw === "price_asc" ||
    raw === "change_desc" ||
    raw === "change_asc" ||
    raw === "rating_desc" ||
    raw === "hot"
    ? raw
    : "price_desc";
}

export default async function MarketPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  ensureRefreshLoop();
  const sp = await searchParams;
  const tab = parseTab(first(sp.tab));
  const q = first(sp.q).slice(0, 80);
  const leagueRaw = Number(first(sp.league));
  const leagueId = Number.isInteger(leagueRaw) && leagueRaw > 0 ? leagueRaw : null;
  const clubRaw = Number(first(sp.club));
  const clubId = Number.isInteger(clubRaw) && clubRaw > 0 ? clubRaw : null;
  const position = parsePos(first(sp.pos));
  const age = parseAge(first(sp.age));
  const sort = parseSort(first(sp.sort));
  const pageRaw = Number(first(sp.page));
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  const user = await getSessionUser();
  const [result, refreshState, index, recommendations, yesterdayBest] = await Promise.all([
    tab === "foryou"
      ? Promise.resolve({ items: [], total: 0, page: 1, totalPages: 1, clubs: [] })
      : queryMarketPlayers({
          tab,
          q,
          leagueId,
          clubId,
          position,
          age,
          sort,
          page,
          pageSize: 30,
        }),
    readRefreshState(),
    readIndexSnapshot(),
    tab === "foryou" ? readRecommendationBoard(user?.id ?? null) : Promise.resolve(null),
    readYesterdayBestCall(),
  ]);
  const tradeCount = user ? await userTradeCount(user.id).catch(() => 0) : 0;
  const starterPicks = user && tradeCount === 0 ? await readStarterPicks().catch(() => []) : [];

  const showMedia = isMediaEnabled();

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Market</h1>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          {universeLabel(extraLeaguesEnabled())} · play money only · updated{" "}
          {formatDataUpdatedAt(refreshState.lastSuccessAt)}
        </p>
        <div style={{ marginTop: 10 }}>
          <LiveDataNote show={tab !== "foryou" && result.total <= 48 && !refreshState.lastSuccessAt} />
        </div>
      </div>

      <MarketStrip index={index} yesterday={yesterdayBest} />

      {starterPicks.length > 0 ? <FirstSessionGuide picks={starterPicks} /> : null}

      <MarketBrowser
        items={result.items}
        total={result.total}
        page={result.page}
        totalPages={result.totalPages}
        clubs={result.clubs}
        showMedia={showMedia}
        leagues={visibleLeagues(extraLeaguesEnabled())}
        current={{
          tab,
          q,
          leagueId,
          clubId,
          position,
          age,
          sort,
        }}
      />
      {tab === "foryou" && recommendations && (
        <RecommendationBoardView board={recommendations} signedIn={Boolean(user)} />
      )}
    </div>
  );
}
