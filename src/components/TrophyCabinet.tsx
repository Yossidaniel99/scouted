"use client";

import { useEffect, useState } from "react";
import { celebrate } from "@/components/CelebrationHost";
import type { AchievementCabinet } from "@/lib/achievements";

const ICONS: Record<string, string> = {
  first_trade: "📈",
  first_sell: "💱",
  ten_trades: "📒",
  fifty_trades: "📚",
  profit_sell: "✅",
  hold_five: "5️⃣",
  hold_fifteen: "🧺",
  full_xi: "⚽",
  player_plus_20: "🚀",
  portfolio_plus_10: "💹",
  portfolio_plus_25: "💹",
  portfolio_plus_50: "💹",
  beat_index: "🏁",
  wonderkid_scout: "🌱",
  hold_recover: "🛟",
  first_scout: "🔎",
  first_call: "📣",
  call_streak_3: "🔥",
  call_streak_7: "🔥",
  call_streak_30: "🔥",
  login_streak_3: "📅",
  login_streak_7: "📅",
  perfect_call: "🎯",
  rare_call: "💎",
  calls_10: "🗓️",
  calls_50: "🗓️",
  call_day_100: "💯",
  calls_week: "7️⃣",
  join_league: "🤝",
  create_league: "🏛️",
  join_duel: "⚔️",
  create_duel: "🗡️",
  win_duel: "🏆",
  duel_wins_3: "🏆",
  duel_wins_10: "🏆",
  human_top_10: "🥇",
  weekly_podium: "🥉",
  half_invested: "💼",
  ten_trophies: "🗄️",
  twenty_trophies: "🏛️",
};

export function TrophyCabinet({ initial }: { initial: AchievementCabinet }) {
  const [cabinet, setCabinet] = useState(initial);

  useEffect(() => {
    setCabinet(initial);
  }, [initial]);

  useEffect(() => {
    if (initial.newlyUnlocked.length === 0) return;
    celebrate(
      initial.newlyUnlocked.length === 1
        ? initial.newlyUnlocked[0]!.title
        : `${initial.newlyUnlocked.length} trophies unlocked`,
    );
  }, [initial.newlyUnlocked]);

  const nearest = cabinet.items
    .filter((item) => !item.unlocked)
    .sort((a, b) => b.progress / b.target - a.progress / a.target)
    .slice(0, 3);

  return (
    <section style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Trophy cabinet</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          {cabinet.unlockedCount}/{cabinet.total}
        </span>
      </div>
      {nearest.length > 0 ? (
        <div className="card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <strong>Next goals</strong>
          {nearest.map((item) => (
            <div key={item.id} style={{ display: "grid", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
                <span>
                  {ICONS[item.id] ?? "🏅"} {item.title}
                </span>
                <span className="muted">
                  {item.progress}/{item.target}
                </span>
              </div>
              <div style={{ height: 8, borderRadius: 999, background: "#1b2230" }}>
                <div
                  style={{
                    width: `${Math.min(100, (item.progress / item.target) * 100)}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: "var(--lime)",
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(148px, 1fr))",
          gap: 8,
        }}
      >
        {cabinet.items.map((item) => (
          <article
            key={item.id}
            className="card"
            style={{
              padding: 12,
              opacity: item.unlocked ? 1 : 0.88,
              borderColor: item.unlocked ? "#3d4d1c" : "var(--line)",
              background: item.unlocked ? undefined : "#121722",
            }}
          >
            <strong style={{ display: "block", color: item.unlocked ? "var(--lime)" : "var(--text)" }}>
              {ICONS[item.id] ?? "🏅"} {item.title}
            </strong>
            <p className="muted" style={{ margin: "6px 0 8px", fontSize: 12, lineHeight: 1.4 }}>
              {item.detail}
            </p>
            <div className="muted" style={{ fontSize: 12 }}>
              {item.unlocked
                ? `Unlocked${item.unlockedAt ? ` · ${item.unlockedAt.slice(0, 10)}` : ""}`
                : `${item.progress}/${item.target}`}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
