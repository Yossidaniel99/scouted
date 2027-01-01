import { CompetitionNav } from "@/components/CompetitionNav";
import { DuelPanel } from "@/components/DuelPanel";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { listDuels } from "@/lib/duels";
import { enabledOAuthProviders } from "@/lib/oauth-providers";

export const dynamic = "force-dynamic";

export default async function DuelsPage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Friend duels</h1>
        <JoinCard nextPath="/duels" providers={enabledOAuthProviders()} />
      </div>
    );
  }
  const duels = await listDuels(user.id);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Friend duels</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Weekly 1-on-1 by portfolio return. Play money only. Computer bots cannot join.
        </p>
      </div>
      <CompetitionNav current="duels" />
      <DuelPanel duels={duels} />
    </div>
  );
}
