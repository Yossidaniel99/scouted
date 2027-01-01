import { GuestJoinForm } from "@/components/GuestJoinForm";
import { PasswordAuthForm } from "@/components/PasswordAuthForm";
import { SocialSignIn } from "@/components/SocialSignIn";
import { getSessionUser } from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function SignInPage() {
  const [user, providers] = await Promise.all([
    getSessionUser(),
    Promise.resolve(enabledOAuthProviders()),
  ]);
  const showSocial =
    providers.google || providers.twitter || providers.facebook || providers.dev;

  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Sign in</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.45 }}>
          Keep a football play-money portfolio across devices with Google or a
          username and password. You can still play as a guest with a nickname.
        </p>
      </div>

      {user && !user.isGuest ? (
        <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
          <p style={{ margin: 0 }}>
            You are signed in as <strong>{user.displayName}</strong>.
          </p>
          <Link href="/market" className="lime-btn">
            Open the market
          </Link>
          <Link href="/profile" className="ghost-btn">
            Account settings
          </Link>
        </div>
      ) : (
        <>
          {user?.isGuest ? (
            <div className="card" style={{ padding: 16 }}>
              <p style={{ margin: 0 }}>
                You are playing as <strong>{user.displayName}</strong> on this
                device.
              </p>
              <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>
                Creating an account or signing in with Google keeps this guest
                portfolio. Signing in to an existing username switches to that
                account.
              </p>
            </div>
          ) : null}

          {showSocial ? (
            <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
              <strong>Google and social sign-in</strong>
              <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
                Continue with Google to keep this portfolio on any device.
              </p>
              <SocialSignIn providers={providers} callbackUrl="/market" />
            </section>
          ) : null}

          <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
            <strong>Username and password</strong>
            <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
              No email is required. Play money only.
            </p>
            <PasswordAuthForm nextPath="/market" guest={Boolean(user?.isGuest)} />
          </section>

          {!user ? (
            <section className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
              <strong>Play as a guest</strong>
              <GuestJoinForm nextPath="/market" />
            </section>
          ) : null}
        </>
      )}

      <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
        By continuing you agree to the <Link href="/terms">Terms</Link> and{" "}
        <Link href="/privacy">Privacy Policy</Link>. Exchange XI is play money
        only and is for players 18+.
      </p>
    </div>
  );
}
