import { notFound } from "next/navigation";
import { readFunnel, readRetentionCohorts } from "@/lib/analytics";
import { socialApiToken, socialTokenMatches } from "@/lib/social/auth";

export const dynamic = "force-dynamic";

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!socialApiToken()) notFound();
  const params = await searchParams;
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  if (!socialTokenMatches(token)) notFound();
  const [cohorts, funnel] = await Promise.all([readRetentionCohorts(), readFunnel()]);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <h1 style={{ margin: 0 }}>Analytics</h1>
      <p className="muted">First-party play events only. No third-party trackers.</p>
      <section className="card" style={{ padding: 16, display: "grid", gap: 6 }}>
        <strong>Funnel</strong>
        <div>Landing {funnel.landing}</div>
        <div>Join {funnel.join}</div>
        <div>First trade {funnel.firstTrade}</div>
        <div>First Daily Call {funnel.firstCall}</div>
      </section>
      <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
        <strong>Retention cohorts</strong>
        {cohorts.length === 0 ? (
          <p className="muted">No join events yet.</p>
        ) : (
          cohorts.map((row) => (
            <div key={row.day} className="muted" style={{ fontSize: 13 }}>
              {row.day}: {row.users} joined · D1 {row.d1} · D7 {row.d7} · D30 {row.d30}
            </div>
          ))
        )}
      </section>
    </div>
  );
}
