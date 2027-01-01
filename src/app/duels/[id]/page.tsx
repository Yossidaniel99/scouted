import Link from "next/link";
import { notFound } from "next/navigation";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { readDuel } from "@/lib/duels";
import { formatPct } from "@/lib/format";
import { enabledOAuthProviders } from "@/lib/oauth-providers";

export const dynamic = "force-dynamic";

export default async function DuelDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  const { id } = await params;
  const duelId = Number(id);
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0 }}>Duel</h1>
        <JoinCard nextPath={`/duels/${id}`} providers={enabledOAuthProviders()} />
      </div>
    );
  }
  if (!Number.isInteger(duelId)) notFound();
  const duel = await readDuel(duelId, user.id);
  if (!duel) notFound();

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <Link href="/duels" className="muted" style={{ fontSize: 13 }}>
        ← Duels
      </Link>
      <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Head to head</h1>
      <p className="muted" style={{ margin: 0 }}>
        {duel.weekKey} · Monday to Sunday, Israel time · {duel.status}
      </p>
      {duel.status === "open" && (
        <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong>Join code {duel.joinCode}</strong>
          <span className="muted" style={{ fontSize: 13 }}>
            {duel.shareLink}
          </span>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        {[duel.creator, duel.opponent].map((side, index) => (
          <div key={index} className="card" style={{ padding: 16 }}>
            <div className="muted" style={{ fontSize: 12 }}>
              {index === 0 ? "Challenger" : "Opponent"}
            </div>
            <strong>{side?.displayName ?? "Waiting"}</strong>
            <div style={{ fontSize: 28, fontWeight: 800, marginTop: 8 }}>
              {side?.returnPct == null ? "—" : formatPct(side.returnPct)}
            </div>
          </div>
        ))}
      </div>
      {duel.status === "closed" && (
        <div className="card" style={{ padding: 16 }}>
          {duel.winnerName ? `${duel.winnerName} won this duel.` : "This duel ended without a winner."}
        </div>
      )}
    </div>
  );
}
