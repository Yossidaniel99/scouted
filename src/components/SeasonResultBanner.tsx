"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { seasonLabel } from "@/lib/season-calendar";

export function SeasonResultBanner({
  seasonId,
  kind,
  periodKey,
  startsAt,
}: {
  seasonId: number;
  kind: string;
  periodKey: string;
  startsAt?: string;
}) {
  const router = useRouter();
  const label =
    startsAt && (kind === "weekly" || kind === "monthly")
      ? seasonLabel(kind, startsAt)
      : periodKey;
  return (
    <div
      className="card"
      style={{
        padding: 16,
        display: "grid",
        gap: 10,
        borderColor: "#6a5420",
        background: "linear-gradient(180deg, rgba(240,193,74,0.16), rgba(16,19,26,0.9))",
      }}
    >
      <strong>Season complete · trophy unlocked</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        The {kind} season {label} has closed. See the podium, promotion, and relegation.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href={`/seasons/${seasonId}`} className="lime-btn">
          Open results
        </Link>
        <button
          type="button"
          className="ghost-btn"
          onClick={async () => {
            await fetch("/api/seasons/seen", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ seasonId }),
            });
            router.refresh();
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
