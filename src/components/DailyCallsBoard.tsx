"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CallsCountdown } from "@/components/CallsCountdown";
import { celebrate } from "@/components/CelebrationHost";
import { formatPct, formatPlayMoney } from "@/lib/format";
import type { CallPlayerView, DailyCallsState } from "@/lib/daily-calls";

export function DailyCallsBoard({
  initial,
  signedIn,
}: {
  initial: DailyCallsState;
  signedIn: boolean;
}) {
  const [state, setState] = useState(initial);
  const [picks, setPicks] = useState<CallPlayerView[]>(
    initial.mine?.picks.map((pick) => ({
      id: pick.id,
      shortName: pick.shortName,
      club: pick.club,
      position: pick.position,
      price: pick.price,
      changePct: pick.changePct,
    })) ?? [],
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CallPlayerView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const locked = state.window.status !== "open";
  const countdownTarget = locked ? state.window.resolvesAfter : state.window.locksAt;
  const countdownLabel = locked
    ? state.window.status === "resolved"
      ? "Next window"
      : "Resolves after the daily update"
    : "Calls lock in";

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void fetch(`/api/calls/search?q=${encodeURIComponent(query)}`, { cache: "no-store" })
        .then((response) => response.json())
        .then((data) => {
          if (Array.isArray(data.players)) setResults(data.players);
        })
        .catch(() => undefined);
    }, 180);
    return () => window.clearTimeout(handle);
  }, [query]);

  const pickedIds = useMemo(() => new Set(picks.map((pick) => pick.id)), [picks]);

  function addPick(player: CallPlayerView) {
    if (locked || picks.length >= 3 || pickedIds.has(player.id)) return;
    setPicks((current) => [...current, player]);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/calls", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerIds: picks.map((pick) => pick.id) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Could not save Daily Calls");
        return;
      }
      if (data.state) setState(data.state);
      celebrate("Daily Calls locked in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <CallsCountdown
        targetIso={state.window.status === "resolved" ? state.window.locksAt : countdownTarget}
        label={state.window.status === "resolved" ? "Window closes" : countdownLabel}
      />

      <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
          <strong>Call day {state.window.callDay}</strong>
          <span className="muted" style={{ fontSize: 13 }}>
            {state.window.humanCallers} human caller{state.window.humanCallers === 1 ? "" : "s"}
          </span>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          Pick three football players you think will rise at the next daily price update.
          A correct rise scores 100 points times rarity. Rarity is 1 divided by the share of
          human callers who picked that player, capped at 10×. Bots are excluded. Free, and
          separate from your portfolio.
        </p>
        {signedIn && (
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
            <span>
              Score <strong>{state.previous?.score ?? state.mine?.score ?? "—"}</strong>
            </span>
            <span>
              Streak <strong>{state.totals.currentStreak}</strong>
            </span>
            <span>
              Total <strong>{state.totals.totalScore}</strong>
            </span>
          </div>
        )}
      </div>

      {!signedIn ? (
        <p className="muted">Sign in to submit Daily Calls. Guests can still read the board.</p>
      ) : (
        <>
          <div style={{ display: "grid", gap: 8 }}>
            {[0, 1, 2].map((index) => {
              const pick = picks[index];
              return (
                <div key={index} className="card" style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between", gap: 12 }}>
                  {pick ? (
                    <>
                      <div>
                        <strong>{pick.shortName}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {pick.position} · {pick.club} · {formatPlayMoney(pick.price)}
                        </div>
                      </div>
                      {!locked && (
                        <button
                          type="button"
                          className="ghost-btn"
                          onClick={() => setPicks((current) => current.filter((row) => row.id !== pick.id))}
                        >
                          Remove
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="muted">Pick {index + 1}</span>
                  )}
                </div>
              );
            })}
          </div>

          {!locked && (
            <>
              <input
                className="input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search football players"
                maxLength={40}
              />
              <div style={{ display: "grid", gap: 6 }}>
                {results.map((player) => (
                  <button
                    key={player.id}
                    type="button"
                    className="card"
                    disabled={pickedIds.has(player.id) || picks.length >= 3}
                    onClick={() => addPick(player)}
                    style={{
                      padding: "10px 12px",
                      display: "flex",
                      justifyContent: "space-between",
                      textAlign: "left",
                      color: "inherit",
                      cursor: "pointer",
                    }}
                  >
                    <span>
                      <strong>{player.shortName}</strong>
                      <span className="muted" style={{ display: "block", fontSize: 12 }}>
                        {player.position} · {player.club}
                      </span>
                    </span>
                    <span className={player.changePct >= 0 ? "up" : "down"}>{formatPct(player.changePct)}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="lime-btn"
                disabled={busy || picks.length !== 3}
                onClick={() => void submit()}
              >
                {busy ? "Saving..." : state.mine ? "Update today's calls" : "Submit today's calls"}
              </button>
            </>
          )}
          {error && <p className="down">{error}</p>}
        </>
      )}

      {state.mine?.score != null && (
        <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong>Your resolved calls · {state.mine.score} pts</strong>
          {state.mine.picks.map((pick) => (
            <div key={pick.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{pick.shortName}</span>
              <span className={pick.correct ? "up" : "muted"}>
                {pick.correct ? "Rose" : "No rise"} · {pick.points ?? 0} pts
                {pick.rarityMult != null ? ` · ${pick.rarityMult.toFixed(2)}×` : ""}
              </span>
            </div>
          ))}
        </section>
      )}

      {state.previous && (
        <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong>Previous call day {state.previous.dayKey}</strong>
          {state.previous.score == null ? (
            <p className="muted" style={{ margin: 0 }}>
              Waiting for the next daily price update to score these calls.
            </p>
          ) : (
            <>
              <div>Score {state.previous.score}</div>
              {state.previous.picks.map((pick) => (
                <div key={pick.id} className="muted" style={{ fontSize: 13 }}>
                  {pick.shortName}: {pick.correct ? "rose" : "did not rise"}
                  {pick.changePctResolved != null ? ` (${formatPct(pick.changePctResolved)})` : ""}
                  {pick.callerCount != null ? ` · ${pick.callerCount} caller${pick.callerCount === 1 ? "" : "s"}` : ""}
                </div>
              ))}
            </>
          )}
        </section>
      )}

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>
          {state.boardDay ? `Daily Calls · ${state.boardDay}` : "Daily Calls leaderboard"}
        </h2>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Human traders only. Computer bots never appear here.
        </p>
        {state.board.length === 0 ? (
          <p className="muted">No scored human calls yet.</p>
        ) : (
          state.board.map((row) => (
            <Link
              key={row.userId}
              href={`/trader/${encodeURIComponent(row.nickname)}`}
              className="card"
              style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between" }}
            >
              <span>
                #{row.rank} {row.displayName}
              </span>
              <strong>{row.score}</strong>
            </Link>
          ))
        )}
      </section>
    </div>
  );
}
