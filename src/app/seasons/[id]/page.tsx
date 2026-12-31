import Link from "next/link";
import { notFound } from "next/navigation";
import { PodiumCelebrate } from "@/components/PodiumCelebrate";
import { SeasonBoardList } from "@/components/SeasonBoardList";
import { getSessionUser } from "@/lib/auth";
import { formatPct } from "@/lib/format";
import { seasonLabel } from "@/lib/season-calendar";
import {
  markSeasonResultSeen,
  readSeasonBoard,
  readSeasonById,
} from "@/lib/seasons";

export const dynamic = "force-dynamic";

export default async function SeasonResultsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const seasonId = Number(id);
  if (!Number.isInteger(seasonId)) notFound();
  const season = await readSeasonById(seasonId);
  if (!season) notFound();
  const user = await getSessionUser();
  if (user && season.status === "closed") {
    await markSeasonResultSeen(user.id, season.id).catch(() => undefined);
  }
  const board = await readSeasonBoard(season.id, 1, 50);
  const podium = board.rows.slice(0, 3);
  const label = seasonLabel(season.kind, season.startsAt);
  const onPodium = Boolean(
    user && season.status === "closed" && podium.some((row) => row.nickname === user.nickname),
  );
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <PodiumCelebrate seasonId={season.id} onPodium={onPodium} />
      <Link href={`/leaderboard?board=${season.kind}`} className="muted" style={{ fontSize: 13 }}>
        ← Competitions
      </Link>
      <div
        className="card"
        style={{
          padding: 18,
          display: "grid",
          gap: 8,
          background: "linear-gradient(180deg, rgba(240,193,74,0.18), rgba(16,19,26,0.95))",
          borderColor: "#6a5420",
        }}
      >
        <div className="muted" style={{ letterSpacing: "0.12em", fontSize: 12, fontWeight: 800 }}>
          {season.status === "closed" ? "SEASON COMPLETE" : "SEASON LIVE"}
        </div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>
          {season.kind === "weekly" ? "Weekly" : "Monthly"} · {label}
        </h1>
        <p className="muted" style={{ margin: 0 }}>
          Ranked by % return. Bonus cash does not count.
        </p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
        {podium.map((row) => (
          <div key={row.nickname} className="card" style={{ padding: 12, textAlign: "center" }}>
            <div style={{ fontSize: 28 }}>{row.rank === 1 ? "🏆" : row.rank === 2 ? "🥈" : "🥉"}</div>
            <strong style={{ display: "block", marginTop: 6 }}>{row.displayName}</strong>
            <div className={row.returnPct >= 0 ? "up" : "down"} style={{ fontWeight: 800 }}>
              {formatPct(row.returnPct)}
            </div>
          </div>
        ))}
      </div>
      <SeasonBoardList rows={board.rows} viewerNickname={user?.nickname} />
    </div>
  );
}
