import { OPERATOR_CONTACT, siteUrl } from "@/lib/legal";

export default function PrivacyPage() {
  return (
    <article style={{ display: "grid", gap: 14, paddingTop: 8, lineHeight: 1.55 }}>
      <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Privacy Policy</h1>
      <p className="muted" style={{ margin: 0 }}>
        Last updated: 1 January 2027. This page describes Exchange XI at{" "}
        {siteUrl()}.
      </p>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Who we are</strong>
        <p className="muted" style={{ margin: 0 }}>
          {OPERATOR_CONTACT}.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>What Exchange XI is</strong>
        <p className="muted" style={{ margin: 0 }}>
          Exchange XI is a free play-money football simulation. Coins and shares
          have no real-money value, cannot be redeemed, and are not a financial
          product. The game is for people aged 18 and over.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Data we collect</strong>
        <p className="muted" style={{ margin: 0 }}>
          If you play as a guest we store the nickname you choose, a session
          cookie, play-money cash, holdings, and trades. If you create a
          username and password we store the username and a slow password hash,
          not the password itself. If you sign in with Google we
          store the provider account id, and when Google supplies them,
          your name, email address, and profile photo URL. You can also upload a
          profile photo and choose a display name. We store a session cookie so
          you stay signed in. Failed password sign-in attempts are counted by
          username and network address to slow guessing.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>How we use data</strong>
        <p className="muted" style={{ margin: 0 }}>
          We use this data to run the game, show leaderboards, keep your
          portfolio, prevent abuse, and meet deletion requests. We also store
          first-party event counts for landing, join, first trade, Daily Calls,
          shares, duels, and return visits so we can see whether the game is
          working. Those events stay on Exchange XI. We do not use third-party
          trackers, and we do not sell personal data. We do not use play-money
          activity for credit, lending, or real-money trading.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Sign-in providers</strong>
        <p className="muted" style={{ margin: 0 }}>
          Google receives the fact that you chose to sign in.
          Google&apos;s own privacy policy applies to that account. We request only
          basic profile and email scopes.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Retention and deletion</strong>
        <p className="muted" style={{ margin: 0 }}>
          You can delete your account from the profile page. Deletion removes the account,
          sessions, linked social ids, uploaded photo, holdings, and trades.
          See <a href="/data-deletion">/data-deletion</a>.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Cookies</strong>
        <p className="muted" style={{ margin: 0 }}>
          We use essential HTTP-only cookies for guest and signed-in sessions.
          We do not use advertising cookies.
        </p>
      </section>
    </article>
  );
}
