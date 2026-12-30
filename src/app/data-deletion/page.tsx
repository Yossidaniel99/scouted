import { OPERATOR_PLACEHOLDER } from "@/lib/legal";
import { sql } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DataDeletionPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  let status: string | null = null;
  if (code) {
    const rows = await sql<{ status: string }>(
      "select status from data_deletion_requests where confirmation_code = $1 limit 1",
      [code],
    ).catch(() => []);
    status = rows[0]?.status ?? "not_found";
  }

  return (
    <article style={{ display: "grid", gap: 14, paddingTop: 8, lineHeight: 1.55 }}>
      <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Data deletion</h1>
      <p className="muted" style={{ margin: 0 }}>
        Exchange XI stores account, session, profile, and play-money game data.
        Coins have no real-money value.
      </p>
      {code ? (
        <section className="card" style={{ padding: 16 }}>
          <strong>Request {code}</strong>
          <p className="muted" style={{ margin: "8px 0 0" }}>
            Status: {status === "completed" ? "completed" : status === "not_found" ? "no matching account" : status ?? "unknown"}.
          </p>
        </section>
      ) : null}
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Delete your account in the app</strong>
        <p className="muted" style={{ margin: 0 }}>
          Sign in, open Profile, and choose Delete account. This removes the
          account, sessions, linked Google/X/Facebook ids, uploaded photo,
          holdings, and trades.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Facebook / Meta</strong>
        <p className="muted" style={{ margin: 0 }}>
          Meta can send a deletion request to{" "}
          <code>/api/facebook/data-deletion</code>. We delete the matching
          Facebook-linked account and return a confirmation code and status URL
          on this page.
        </p>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Email request</strong>
        <p className="muted" style={{ margin: 0 }}>
          You can also write to {OPERATOR_PLACEHOLDER.email} from the address
          on the account. Operator contact details are placeholders until they
          are filled in.
        </p>
      </section>
    </article>
  );
}
