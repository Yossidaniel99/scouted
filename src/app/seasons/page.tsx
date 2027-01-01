import Link from "next/link";
import { seasonLabel } from "@/lib/season-calendar";
import { listSeasons, readOpenSeason } from "@/lib/seasons";

export const dynamic = "force-dynamic";

export default async function SeasonsIndexPage() {
  const [weekly, monthly, seasons] = await Promise.all([
    readOpenSeason("weekly").catch(() => null),
    readOpenSeason("monthly").catch(() => null),
    listSeasons(24).catch(() => []),
  ]);
  const currentIds = new Set([weekly?.id, monthly?.id].filter((id): id is number => id != null));
  const past = seasons.filter((season) => !currentIds.has(season.id));

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Seasons</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Weekly and monthly boards ranked by trading return. Bonus cash does not count.
        </p>
      </div>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Current seasons</h2>
        {[weekly, monthly].filter(Boolean).map((season) => (
          <Link
            key={season!.id}
            href={`/seasons/${season!.id}`}
            className="card"
            style={{ padding: 16, display: "grid", gap: 4 }}
          >
            <strong>
              {season!.kind === "weekly" ? "Weekly" : "Monthly"} · {seasonLabel(season!.kind, season!.startsAt)}
            </strong>
            <span className="muted" style={{ fontSize: 13 }}>
              Live · {season!.periodKey}
            </span>
          </Link>
        ))}
        {!weekly && !monthly ? (
          <p className="muted">Current season boards open after standings are ready.</p>
        ) : null}
      </section>

      <section style={{ display: "grid", gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>Past seasons</h2>
        {past.length === 0 ? (
          <p className="muted">No closed seasons yet.</p>
        ) : (
          past.map((season) => (
            <Link
              key={season.id}
              href={`/seasons/${season.id}`}
              className="card"
              style={{ padding: 16, display: "grid", gap: 4 }}
            >
              <strong>
                {season.kind === "weekly" ? "Weekly" : "Monthly"} · {seasonLabel(season.kind, season.startsAt)}
              </strong>
              <span className="muted" style={{ fontSize: 13 }}>
                {season.status === "closed" ? "Closed" : "Open"} · {season.periodKey}
              </span>
            </Link>
          ))
        )}
      </section>
    </div>
  );
}
