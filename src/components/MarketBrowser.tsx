"use client";

import { useMemo, useState } from "react";
import type { QuoteCardData } from "@/lib/market";
import { LEAGUES, POSITIONS } from "@/lib/players";
import { QuoteRow } from "./QuoteRow";

export function MarketBrowser({
  quotes,
  initialProspects = false,
}: {
  quotes: QuoteCardData[];
  initialProspects?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState("ALL");
  const [league, setLeague] = useState("ALL");
  const [age, setAge] = useState("ALL");
  const [prospectsOnly, setProspectsOnly] = useState(initialProspects);
  const [sort, setSort] = useState<"movers" | "price" | "potential">("movers");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = quotes.filter((quote) => {
      if (prospectsOnly && !quote.player.prospect) return false;
      if (position !== "ALL" && quote.player.position !== position) return false;
      if (league !== "ALL" && quote.player.league !== league) return false;
      if (age === "U19" && quote.age > 19) return false;
      if (age === "U21" && quote.age > 21) return false;
      if (age === "23+" && quote.age < 23) return false;
      if (!q) return true;
      return (
        quote.player.name.toLowerCase().includes(q) ||
        quote.player.club.toLowerCase().includes(q) ||
        quote.player.nation.toLowerCase().includes(q)
      );
    });
    rows.sort((a, b) => {
      if (sort === "price") return b.price - a.price;
      if (sort === "potential") return b.player.potential - a.player.potential;
      return Math.abs(b.changePct) - Math.abs(a.changePct);
    });
    return rows;
  }, [quotes, query, position, league, age, prospectsOnly, sort]);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <input
        className="field"
        placeholder="Search players, clubs, nations"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
        <button
          type="button"
          className="chip"
          data-active={prospectsOnly ? "true" : "false"}
          onClick={() => setProspectsOnly((value) => !value)}
        >
          Prospects
        </button>
        {["ALL", "U19", "U21", "23+"].map((value) => (
          <button
            key={value}
            type="button"
            className="chip"
            data-active={age === value ? "true" : "false"}
            onClick={() => setAge(value)}
          >
            {value === "ALL" ? "Any age" : value}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
        <button
          type="button"
          className="chip"
          data-active={position === "ALL" ? "true" : "false"}
          onClick={() => setPosition("ALL")}
        >
          All positions
        </button>
        {POSITIONS.map((value) => (
          <button
            key={value}
            type="button"
            className="chip"
            data-active={position === value ? "true" : "false"}
            onClick={() => setPosition(value)}
          >
            {value}
          </button>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <select
          className="field"
          value={league}
          onChange={(event) => setLeague(event.target.value)}
        >
          <option value="ALL">All leagues</option>
          {LEAGUES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <select
          className="field"
          value={sort}
          onChange={(event) =>
            setSort(event.target.value as "movers" | "price" | "potential")
          }
        >
          <option value="movers">Biggest movers</option>
          <option value="price">Highest price</option>
          <option value="potential">Highest potential</option>
        </select>
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {filtered.length} players
      </p>
      <div style={{ display: "grid", gap: 8 }}>
        {filtered.map((quote) => (
          <QuoteRow key={quote.player.id} quote={quote} />
        ))}
      </div>
    </div>
  );
}
