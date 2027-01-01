import Link from "next/link";
import { DailyScoutBoard, StreakClaim } from "@/components/DailyScoutBoard";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { ensureRefreshLoop } from "@/lib/refresh";

export const dynamic = "force-dynamic";

export default async function ScoutPage() {
  ensureRefreshLoop();
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Daily scout</h1>
        <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>
          Sign in to reveal three real football players aged 21 or under from priced leagues.
        </p>
        <JoinCard nextPath="/scout" providers={enabledOAuthProviders()} />
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Daily scout</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Once a day, flip three real football players aged 21 or under. Stats and prices come from
          stored Exchange XI data. No packs, no discounts.
        </p>
      </div>
      <StreakClaim />
      <Link href="/calls" className="card" style={{ padding: 16 }}>
        <strong>Daily Calls</strong>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Pick three football players to rise by the next daily update.
        </p>
      </Link>
      <DailyScoutBoard initialCards={null} />
    </div>
  );
}
