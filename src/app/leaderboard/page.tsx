import { getSessionUser } from "@/lib/auth";
import { formatPct } from "@/lib/market";
import { Money } from "@/components/Money";
import { getLeaderboard } from "@/lib/portfolio";

export default async function LeaderboardPage() {
  const [rows, user] = await Promise.all([getLeaderboard(50), getSessionUser()]);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Leaderboard</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Ranked by play-money portfolio value. House scouts are marked.
        </p>
      </div>
      <div style={{ display: "grid", gap: 8 }}>
        {rows.map((row) => {
          const mine = user?.nickname === row.nickname;
          return (
            <div
              key={row.nickname}
              className="card"
              style={{
                padding: "12px 14px",
                display: "grid",
                gridTemplateColumns: "36px 1fr auto",
                gap: 10,
                alignItems: "center",
                borderColor: mine ? "var(--lime)" : undefined,
              }}
            >
              <strong className="muted">{row.rank}</strong>
              <div>
                <strong>{row.nickname}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  {row.isHouse ? "House scout" : mine ? "You" : "Scout"}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontWeight: 700 }}><Money coins={row.totalValue} /></div>
                <div
                  className={row.pnl > 0 ? "up" : row.pnl < 0 ? "down" : "muted"}
                  style={{ fontSize: 12 }}
                >
                  {formatPct(row.pnlPct)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
