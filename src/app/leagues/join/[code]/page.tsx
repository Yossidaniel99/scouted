import { FriendLeaguePanel } from "@/components/FriendLeaguePanel";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { listFriendLeagues, readFriendLeagueByCode } from "@/lib/friend-leagues";
import { enabledOAuthProviders } from "@/lib/oauth-providers";

export const dynamic = "force-dynamic";

export default async function JoinLeaguePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const league = await readFriendLeagueByCode(code);
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Join {league?.name ?? "friend league"}</h1>
        <JoinCard nextPath={`/leagues/join/${encodeURIComponent(code)}`} providers={enabledOAuthProviders()} />
      </div>
    );
  }
  const leagues = await listFriendLeagues(user.id);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <h1 style={{ margin: 0 }}>Join {league?.name ?? "friend league"}</h1>
      <p className="muted" style={{ margin: 0 }}>
        Invite code {code.toUpperCase()}
      </p>
      <FriendLeaguePanel leagues={leagues} defaultCode={code.toUpperCase()} />
    </div>
  );
}
