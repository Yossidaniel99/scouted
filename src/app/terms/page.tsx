import { OPERATOR_CONTACT } from "@/lib/legal";

export default function TermsPage() {
  return (
    <article style={{ display: "grid", gap: 14, paddingTop: 8, lineHeight: 1.55 }}>
      <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Terms of Use</h1>
      <p className="muted" style={{ margin: 0 }}>
        Last updated: 1 January 2027.
      </p>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Operator</strong>
        <p className="muted" style={{ margin: 0 }}>
          {OPERATOR_CONTACT}.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Play money only</strong>
        <p className="muted" style={{ margin: 0 }}>
          Exchange XI is a free simulation. Coins, share prices, and leaderboard
          scores are play money. They have no cash value, cannot be bought,
          sold, withdrawn, or redeemed, and do not represent ownership of any
          football player or club. New wallets start with €10M play money
          (10 coins at €1M per coin). You may trade whole or fractional shares.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Age</strong>
        <p className="muted" style={{ margin: 0 }}>
          You must be 18 or older to create an account or play.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Accounts</strong>
        <p className="muted" style={{ margin: 0 }}>
          You may play as a guest with a nickname, create a username and
          password, or sign in with Google, X, or Facebook. Guest progress is
          stored against this device session. If you sign in on the same device,
          that guest portfolio can be linked to the new account. Username
          accounts do not require an email, and a forgotten password cannot be
          recovered unless Google is also linked. Display names must follow the
          in-app rules. Do not impersonate other people.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Acceptable use</strong>
        <p className="muted" style={{ margin: 0 }}>
          Do not abuse the service, scrape it aggressively, or try to break
          other players&apos; accounts. We may suspend accounts that break these
          terms.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>No warranty</strong>
        <p className="muted" style={{ margin: 0 }}>
          Prices, stats, and availability can change. The game is provided as
          is, without a promise of uninterrupted service.
        </p>
      </section>
    </article>
  );
}
