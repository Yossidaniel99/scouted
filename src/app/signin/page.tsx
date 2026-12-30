import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function SignInPage() {
  const [user, providers] = await Promise.all([
    getSessionUser(),
    Promise.resolve(enabledOAuthProviders()),
  ]);

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Sign in</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.45 }}>
          Use Google, X, or Facebook to keep a portfolio across devices. You can
          still play as a guest with a nickname.
        </p>
      </div>
      {user ? (
        <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
          <p style={{ margin: 0 }}>
            You are playing as <strong>{user.displayName}</strong>
            {user.isGuest ? " on this device" : ""}.
          </p>
          {user.isGuest ? (
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Signing in now links this guest portfolio to that social account.
            </p>
          ) : null}
          <JoinCard nextPath="/market" providers={providers} />
        </div>
      ) : (
        <JoinCard nextPath="/market" providers={providers} />
      )}
      <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
        By continuing you agree to the <Link href="/terms">Terms</Link> and{" "}
        <Link href="/privacy">Privacy Policy</Link>. Exchange XI is play money
        only and is for players 18+.
      </p>
    </div>
  );
}
