import Link from "next/link";
import { BotBadge } from "@/components/BotBadge";
import { Money } from "@/components/Money";
import { TraderAvatar } from "@/components/TraderAvatar";
import { formatPct } from "@/lib/format";
import type { SeasonStandingRow } from "@/lib/seasons";

export function SeasonBoardList({
  rows,
  viewerNickname,
}: {
  rows: SeasonStandingRow[];
  viewerNickname?: string | null;
}) {
  if (rows.length === 0) return <p className="muted">No scouts on this board yet.</p>;
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {rows.map((row) => {
        const mine = viewerNickname === row.nickname;
        const medal = row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : null;
        return (
          <Link
            key={row.nickname}
            href={`/trader/${encodeURIComponent(row.nickname)}`}
            className="card"
            style={{
              padding: "12px 14px",
              display: "grid",
              gridTemplateColumns: "36px 36px minmax(0, 1fr) auto",
              gap: 10,
              alignItems: "center",
              borderColor: mine ? "var(--lime)" : row.rank <= 3 ? "#6a5420" : undefined,
            }}
          >
            <strong className="muted">{medal ?? row.rank}</strong>
            <TraderAvatar
              nickname={row.displayName}
              isBot={row.isBot}
              avatarSeed={row.avatarSeed}
              avatarUrl={null}
            />
            <div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <strong>{row.displayName}</strong>
                {row.isBot && <BotBadge compact />}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {mine ? "You" : row.isBot ? "Computer rival" : "Human scout"}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              <div
                className={row.returnPct > 0 ? "up" : row.returnPct < 0 ? "down" : "muted"}
                style={{ fontWeight: 800 }}
              >
                {formatPct(row.returnPct)}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                <Money coins={row.totalValue} />
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
