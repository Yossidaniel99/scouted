import { OPERATOR_PLACEHOLDER, PUBLIC_SITE } from "@/lib/legal";

export default function PrivacyPage() {
  return (
    <article style={{ display: "grid", gap: 14, paddingTop: 8, lineHeight: 1.55 }}>
      <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Privacy Policy</h1>
      <p className="muted" style={{ margin: 0 }}>
        Last updated: 30 December 2026. This page describes Exchange XI at{" "}
        {PUBLIC_SITE}.
      </p>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Who we are</strong>
        <p className="muted" style={{ margin: 0 }}>
          Operator: {OPERATOR_PLACEHOLDER.name}. Contact:{" "}
          {OPERATOR_PLACEHOLDER.email}. Address: {OPERATOR_PLACEHOLDER.address}.
          These operator details are placeholders and must be filled in before
          Google or Meta app review.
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
          cookie, play-money cash, holdings, and trades. If you sign in with
          Google, X, or Facebook we store the provider account id, and when the
          provider supplies them, your name, email address, and profile photo
          URL. You can also upload a profile photo and choose a display name.
          We store a session cookie so you stay signed in.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>How we use data</strong>
        <p className="muted" style={{ margin: 0 }}>
          We use this data to run the game, show leaderboards, keep your
          portfolio, prevent abuse, and meet deletion requests. We do not sell
          personal data. We do not use play-money activity for credit, lending,
          or real-money trading.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Sign-in providers</strong>
        <p className="muted" style={{ margin: 0 }}>
          Google, X, and Facebook receive the fact that you chose to sign in.
          Their own privacy policies apply to those accounts. We request only
          basic profile and email scopes where the provider offers them. X may
          not provide an email address.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Retention and deletion</strong>
        <p className="muted" style={{ margin: 0 }}>
          You can delete your account from the profile page. Facebook users can
          also use the data-deletion callback. Deletion removes the account,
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
