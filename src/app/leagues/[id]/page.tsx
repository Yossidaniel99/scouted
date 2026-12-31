import Link from "next/link";
import { notFound } from "next/navigation";
import { SeasonBoardList } from "@/components/SeasonBoardList";
import { getSessionUser } from "@/lib/auth";
import { readFriendLeague } from "@/lib/friend-leagues";
import { ensureCompetitionState } from "@/lib/seasons";

export const dynamic = "force-dynamic";

export default async function FriendLeaguePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) notFound();
  const { id } = await params;
  const leagueId = Number(id);
  if (!Number.isInteger(leagueId)) notFound();
  await ensureCompetitionState().catch(() => undefined);
  const league = await readFriendLeague(leagueId, user.id);
  if (!league) notFound();
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <Link href="/leagues" className="muted" style={{ fontSize: 13 }}>
        ← Friend leagues
      </Link>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>{league.name}</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Invite code {league.inviteCode}
        </p>
        <p className="muted" style={{ margin: "4px 0 0", fontSize: 12, wordBreak: "break-all" }}>
          {league.inviteLink}
        </p>
      </div>
      <SeasonBoardList
        rows={league.rows.map((row) => ({
          rank: row.rank,
          userId: row.userId,
          nickname: row.nickname,
          displayName: row.displayName,
          isBot: row.isBot,
          avatarSeed: row.avatarSeed,
          returnPct: row.returnPct,
          totalValue: row.totalValue,
        }))}
        viewerNickname={user.nickname}
      />
    </div>
  );
}
