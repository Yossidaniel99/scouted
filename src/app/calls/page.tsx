import { DailyCallsBoard } from "@/components/DailyCallsBoard";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { readDailyCallsState } from "@/lib/daily-calls";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { ensureRefreshLoop } from "@/lib/refresh";

export const dynamic = "force-dynamic";

export default async function CallsPage() {
  ensureRefreshLoop();
  const user = await getSessionUser();
  const state = await readDailyCallsState(user?.id ?? null);
  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Daily Calls</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          A free daily market call. Three football players, scored after the next Asia/Jerusalem
          price update. Play money only.
        </p>
      </div>
      {!user && <JoinCard nextPath="/calls" providers={enabledOAuthProviders()} />}
      <DailyCallsBoard initial={state} signedIn={Boolean(user)} />
    </div>
  );
}
