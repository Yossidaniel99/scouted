"use client";

import { useEffect, useState } from "react";
import { celebrate } from "@/components/CelebrationHost";
import type { AchievementCabinet } from "@/lib/achievements";

export function TrophyCabinet({ initial }: { initial: AchievementCabinet }) {
  const [cabinet, setCabinet] = useState(initial);

  useEffect(() => {
    if (initial.newlyUnlocked.length === 0) return;
    celebrate(
      initial.newlyUnlocked.length === 1
        ? initial.newlyUnlocked[0]!.title
        : `${initial.newlyUnlocked.length} trophies unlocked`,
    );
  }, [initial.newlyUnlocked]);

  useEffect(() => {
    void fetch("/api/achievements", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        if (Array.isArray(data.items)) setCabinet(data);
        if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
          celebrate(
            data.newlyUnlocked.length === 1
              ? data.newlyUnlocked[0].title
              : `${data.newlyUnlocked.length} trophies unlocked`,
          );
        }
      })
      .catch(() => undefined);
  }, []);

  return (
    <section style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Trophy cabinet</h2>
        <span className="muted" style={{ fontSize: 13 }}>
          {cabinet.unlockedCount}/{cabinet.total}
        </span>
      </div>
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
              opacity: item.unlocked ? 1 : 0.62,
              borderColor: item.unlocked ? "#3d4d1c" : "var(--line)",
            }}
          >
            <strong style={{ display: "block", color: item.unlocked ? "var(--lime)" : "var(--text)" }}>
              {item.title}
            </strong>
            <p className="muted" style={{ margin: "6px 0 8px", fontSize: 12, lineHeight: 1.4 }}>
              {item.detail}
            </p>
            <div className="muted" style={{ fontSize: 12 }}>
              {item.unlocked ? "Unlocked" : `${item.progress}/${item.target}`}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
