"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatPct, formatPlayMoney } from "@/lib/format";
import type { ScoutCard } from "@/lib/daily-scout";

function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "Asia/Jerusalem";
  }
}

export function DailyScoutBoard({ initialCards }: { initialCards: ScoutCard[] | null }) {
  const [cards, setCards] = useState<ScoutCard[] | null>(initialCards);
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (initialCards) return;
    void fetch(`/api/scout?tz=${encodeURIComponent(localZone())}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (Array.isArray(data.cards)) setCards(data.cards);
      })
      .catch(() => undefined);
  }, [initialCards]);

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/scout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ timeZone: localZone() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Could not reveal today's scout");
        return;
      }
      setCards(data.cards ?? []);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {!cards ? (
        <button type="button" className="lime-btn" disabled={busy} onClick={() => void reveal()}>
          {busy ? "Scouting..." : "Reveal today's 3"}
        </button>
      ) : (
        <div className="xi-scout-grid">
          {cards.map((card) => {
            const open = Boolean(flipped[card.id]);
            return (
              <div key={card.id} className="xi-scout-slot">
                <button
                  type="button"
                  className="xi-scout-card"
                  data-flipped={open ? "true" : "false"}
                  onClick={() => setFlipped((current) => ({ ...current, [card.id]: true }))}
                >
                  <span className="xi-scout-face xi-scout-back">
                    <strong>Scout</strong>
                    <span>Tap to flip</span>
                  </span>
                  <span className="xi-scout-face xi-scout-front">
                    <strong>{card.shortName}</strong>
                    <span>
                      {card.age}y · {card.position} · {card.club}
                    </span>
                    <span>{formatPlayMoney(card.price)}</span>
                    <span className={card.changePct >= 0 ? "up" : "down"}>{formatPct(card.changePct)} today</span>
                    <span className="muted">
                      {card.seasonMinutes != null ? `${card.seasonMinutes} min` : "Minutes —"} ·{" "}
                      {card.seasonGoals != null ? `${card.seasonGoals} G` : "G —"} ·{" "}
                      {card.seasonAssists != null ? `${card.seasonAssists} A` : "A —"}
                    </span>
                    <span className="muted">
                      Rating {card.recentAvgRating != null ? card.recentAvgRating.toFixed(2) : "—"} · week{" "}
                      {formatPct(card.weekChangePct)}
                    </span>
                  </span>
                </button>
                {open && (
                  <Link href={`/player/${card.id}`} className="lime-btn">
                    Buy {card.shortName}
                  </Link>
                )}
              </div>
            );
          })}
        </div>
      )}
      {error && (
        <p className="down" style={{ margin: 0, fontWeight: 700 }}>
          {error}
        </p>
      )}
    </div>
  );
}

export function StreakClaim() {
  const router = useRouter();
  const [label, setLabel] = useState("Claim daily bonus");
  const [detail, setDetail] = useState("Play-money bonus. Not counted in season return.");
  const [busy, setBusy] = useState(false);
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    void fetch(`/api/streak?tz=${encodeURIComponent(localZone())}`, { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (data.claimedToday) {
          setClaimed(true);
          setLabel(`Streak ${data.streakCount} · claimed`);
        } else if (data.nextBonusCoins) {
          setDetail(`Next claim ${formatPlayMoney(Number(data.nextBonusCoins))}. Miss a day and the streak resets.`);
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
      <strong>Daily login streak</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {detail}
      </p>
      <button
        type="button"
        className="lime-btn"
        disabled={busy || claimed}
        onClick={async () => {
          setBusy(true);
          try {
            const response = await fetch("/api/streak", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ timeZone: localZone() }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) {
              setDetail(data.error ?? "Could not claim");
              return;
            }
            setClaimed(true);
            setLabel(`Streak ${data.streakCount} · claimed`);
            setDetail(`Credited ${formatPlayMoney(Number(data.credited))} as bonus cash.`);
            window.dispatchEvent(new Event("xi-session-refresh"));
            window.dispatchEvent(new Event("xi-notifications-refresh"));
            router.refresh();
          } finally {
            setBusy(false);
          }
        }}
      >
        {label}
      </button>
    </div>
  );
}
