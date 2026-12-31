import { CompetitionNav } from "@/components/CompetitionNav";
import { FriendLeaguePanel } from "@/components/FriendLeaguePanel";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { listFriendLeagues } from "@/lib/friend-leagues";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { ensureCompetitionState } from "@/lib/seasons";

export const dynamic = "force-dynamic";

export default async function LeaguesPage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Friend leagues</h1>
        <JoinCard nextPath="/leagues" providers={enabledOAuthProviders()} />
      </div>
    );
  }
  await ensureCompetitionState().catch(() => undefined);
  const leagues = await listFriendLeagues(user.id);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Friend leagues</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          Private boards with invite codes and links. Ranked by competition return.
        </p>
      </div>
      <CompetitionNav current="friends" />
      <FriendLeaguePanel leagues={leagues} />
    </div>
  );
}
