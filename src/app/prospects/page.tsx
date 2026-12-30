import { MarketBrowser } from "@/components/MarketBrowser";
import { universeLabel, visibleLeagues, type PositionGroup } from "@/lib/club-meta";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { queryMarketPlayers, type MarketSort } from "@/lib/market-db";
import { isMediaEnabled } from "@/lib/media-flag";
import { ensureRefreshLoop } from "@/lib/refresh";

export const dynamic = "force-dynamic";

type RawSearchParams = Record<string, string | string[] | undefined>;

function first(val: string | string[] | undefined): string {
  return Array.isArray(val) ? (val[0] ?? "") : (val ?? "");
}

function parsePos(raw: string): PositionGroup | "ALL" {
  return raw === "GK" || raw === "DF" || raw === "MF" || raw === "FW" ? raw : "ALL";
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

export default async function ProspectsPage({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  ensureRefreshLoop();
  const sp = await searchParams;
  const q = first(sp.q).slice(0, 80);
  const leagueRaw = Number(first(sp.league));
  const leagueId = Number.isInteger(leagueRaw) && leagueRaw > 0 ? leagueRaw : null;
  const clubRaw = Number(first(sp.club));
  const clubId = Number.isInteger(clubRaw) && clubRaw > 0 ? clubRaw : null;
  const position = parsePos(first(sp.pos));
  const sort = parseSort(first(sp.sort));
  const pageRaw = Number(first(sp.page));
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;

  const result = await queryMarketPlayers({
    tab: "u23",
    q,
    leagueId,
    clubId,
    position,
    age: "u23",
    sort,
    page,
    pageSize: 30,
  });

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>U23 Prospects</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Players aged 23 and under across {universeLabel(extraLeaguesEnabled())}.
        </p>
      </div>
      <MarketBrowser
        items={result.items}
        total={result.total}
        page={result.page}
        totalPages={result.totalPages}
        clubs={result.clubs}
        showMedia={isMediaEnabled()}
        leagues={visibleLeagues(extraLeaguesEnabled())}
        basePath="/prospects"
        current={{
          tab: "u23",
          q,
          leagueId,
          clubId,
          position,
          age: "u23",
          sort,
        }}
      />
    </div>
  );
}
