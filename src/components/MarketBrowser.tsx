"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TOP_5_LEAGUES, type PositionGroup, type TopLeague } from "@/lib/club-meta";
import type {
  AgeFilter,
  ClubOption,
  MarketSort,
  MarketTab,
  PlayerCardItem,
} from "@/lib/market-db";
import { QuoteRow } from "./QuoteRow";

const TABS: Array<{ id: MarketTab; label: string }> = [
  { id: "all", label: "All players" },
  { id: "foryou", label: "For you" },
  { id: "hot", label: "Hot (7d)" },
  { id: "u23", label: "U23" },
  { id: "movers", label: "Top movers" },
];

const POSITIONS: Array<PositionGroup | "ALL"> = ["ALL", "GK", "DF", "MF", "FW"];

const AGES: Array<{ id: AgeFilter; label: string }> = [
  { id: "all", label: "Any age" },
  { id: "u21", label: "U21" },
  { id: "u23", label: "U23" },
  { id: "24-27", label: "24–27" },
  { id: "28+", label: "28+" },
];

export function MarketBrowser({
  items,
  total,
  page,
  totalPages,
  clubs,
  showMedia,
  leagues = TOP_5_LEAGUES,
  basePath = "/market",
  current,
}: {
  items: PlayerCardItem[];
  total: number;
  page: number;
  totalPages: number;
  clubs: ClubOption[];
  showMedia: boolean;
  leagues?: readonly TopLeague[];
  basePath?: string;
  current: {
    tab: MarketTab;
    q: string;
    leagueId: number | null;
    clubId: number | null;
    position: PositionGroup | "ALL";
    age: AgeFilter;
    sort: MarketSort;
  };
}) {
  const router = useRouter();
  const [searchInput, setSearchInput] = useState(current.q);
  const [filtersOpen, setFiltersOpen] = useState(false);

  function navigate(next: Partial<typeof current> & { page?: number }) {
    const merged = {
      ...current,
      ...next,
    };
    const params = new URLSearchParams();
    if (merged.tab !== "all") params.set("tab", merged.tab);
    if (merged.q.trim()) params.set("q", merged.q.trim());
    if (merged.leagueId) params.set("league", String(merged.leagueId));
    if (merged.clubId) params.set("club", String(merged.clubId));
    if (merged.position !== "ALL") params.set("pos", merged.position);
    if (merged.age !== "all" && merged.tab !== "u23") params.set("age", merged.age);
    if (merged.sort !== "price_desc" && merged.tab === "all") {
      params.set("sort", merged.sort);
    }
    const targetPage = next.page ?? 1;
    if (targetPage > 1) params.set("page", String(targetPage));
    const qs = params.toString();
    router.push(qs ? `${basePath}?${qs}` : basePath);
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {/* Tabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className="chip"
            data-active={current.tab === t.id}
            onClick={() => navigate({ tab: t.id, page: 1 })}
          >
            {t.label}
          </button>
        ))}
      </div>

      {current.tab === "foryou" ? null : (
      <>
      {/* Search */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          navigate({ q: searchInput, page: 1 });
        }}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          className="input"
          type="search"
          placeholder="Search player, club, or nation"
          style={{ flex: 1, minWidth: 0 }}
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
        />
        <button type="submit" className="chip" data-active="true">
          Search
        </button>
        {current.q && (
          <button
            type="button"
            className="chip"
            onClick={() => {
              setSearchInput("");
              navigate({ q: "", page: 1 });
            }}
          >
            Clear
          </button>
        )}
      </form>

      <button
        type="button"
        className="chip market-filters-toggle"
        onClick={() => setFiltersOpen((open) => !open)}
      >
        {filtersOpen ? "Hide filters" : "Filters"}
      </button>
      {/* Filters */}
      <div
        className="market-filters-extra"
        data-open={filtersOpen ? "true" : "false"}
        style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}
      >
        <select
          className="input"
          aria-label="League"
          style={{ width: "auto", minWidth: 150 }}
          value={current.leagueId ?? ""}
          onChange={(event) => {
            const val = event.target.value ? Number(event.target.value) : null;
            navigate({ leagueId: val, clubId: null, page: 1 });
          }}
        >
          <option value="">All leagues</option>
          {leagues.map((l) => (
            <option key={l.id} value={l.id}>
              {l.flag} {l.name}
            </option>
          ))}
        </select>

        {clubs.length > 0 && (
          <select
            className="input"
            aria-label="Club"
            style={{ width: "auto", minWidth: 150 }}
            value={current.clubId ?? ""}
            onChange={(event) => {
              const val = event.target.value ? Number(event.target.value) : null;
              navigate({ clubId: val, page: 1 });
            }}
          >
            <option value="">All clubs ({clubs.length})</option>
            {clubs.map((c) => (
              <option key={c.apiTeamId} value={c.apiTeamId}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <div style={{ display: "flex", gap: 4 }}>
          {POSITIONS.map((pos) => (
            <button
              key={pos}
              type="button"
              className="chip"
              data-active={current.position === pos}
              onClick={() => navigate({ position: pos, page: 1 })}
            >
              {pos}
            </button>
          ))}
        </div>

        {current.tab !== "u23" && (
          <select
            className="input"
            aria-label="Age"
            style={{ width: "auto" }}
            value={current.age}
            onChange={(event) =>
              navigate({ age: event.target.value as AgeFilter, page: 1 })
            }
          >
            {AGES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        )}

        {current.tab === "all" && (
          <select
            className="input"
            aria-label="Sort"
            style={{ width: "auto" }}
            value={current.sort}
            onChange={(event) =>
              navigate({ sort: event.target.value as MarketSort, page: 1 })
            }
          >
            <option value="price_desc">Price: High → Low</option>
            <option value="price_asc">Price: Low → High</option>
            <option value="rating_desc">Recent Rating: High → Low</option>
            <option value="change_desc">Top Gainers</option>
            <option value="change_asc">Top Fallers</option>
            <option value="hot">Most Traded (7d)</option>
          </select>
        )}
      </div>

      {/* Count & Pagination header */}
      <div
        className="muted"
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: 13,
        }}
      >
        <span>
          {total.toLocaleString()} player{total === 1 ? "" : "s"} · page {page} of{" "}
          {totalPages}
        </span>
      </div>

      {/* Rows */}
      <div style={{ display: "grid", gap: 8 }}>
        {items.length === 0 ? (
          <div className="card" style={{ padding: 20, textAlign: "center" }}>
            <p className="muted" style={{ margin: 0 }}>
              No players match these filters.
            </p>
          </div>
        ) : (
          items.map((item) => (
            <QuoteRow key={item.id} quote={item} showMedia={showMedia} />
          ))
        )}
      </div>

      {/* Pagination controls */}
      {totalPages > 1 && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            paddingTop: 6,
          }}
        >
          <button
            type="button"
            className="chip"
            disabled={page <= 1}
            onClick={() => navigate({ page: Math.max(1, page - 1) })}
            style={{ opacity: page <= 1 ? 0.45 : 1 }}
          >
            ← Previous
          </button>
          <span className="muted" style={{ fontSize: 13 }}>
            Page {page} / {totalPages}
          </span>
          <button
            type="button"
            className="chip"
            disabled={page >= totalPages}
            onClick={() => navigate({ page: Math.min(totalPages, page + 1) })}
            style={{ opacity: page >= totalPages ? 0.45 : 1 }}
          >
            Next →
          </button>
        </div>
      )}
      </>
      )}
    </div>
  );
}
