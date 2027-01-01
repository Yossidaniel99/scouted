import { DuelPanel } from "@/components/DuelPanel";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { listDuels, readDuelByCode } from "@/lib/duels";
import { enabledOAuthProviders } from "@/lib/oauth-providers";

export const dynamic = "force-dynamic";

export default async function JoinDuelPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const duel = await readDuelByCode(code);
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Join duel</h1>
        <JoinCard nextPath={`/duels/join/${encodeURIComponent(code)}`} providers={enabledOAuthProviders()} />
      </div>
    );
  }
  const duels = await listDuels(user.id);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <h1 style={{ margin: 0 }}>Join duel {code.toUpperCase()}</h1>
      {!duel && <p className="muted">That duel code is not valid.</p>}
      <DuelPanel duels={duels} defaultCode={code.toUpperCase()} />
    </div>
  );
}
