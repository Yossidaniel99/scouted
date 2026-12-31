import { cookies } from "next/headers";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SOCIAL_PREVIEW_COOKIE, socialApiToken, socialPreviewCookieMatches } from "@/lib/social/auth";
import { listSocialCandidates } from "@/lib/social/candidates";
import { todayJerusalem } from "@/lib/social/dates";
import { twitterWeightedLength } from "@/lib/social/tweet";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Social preview · Exchange XI",
  robots: { index: false, follow: false },
};

export default async function AdminSocialPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!socialApiToken()) notFound();
  const params = await searchParams;
  if (params.token !== undefined) notFound();
  const cookie = (await cookies()).get(SOCIAL_PREVIEW_COOKIE)?.value;
  if (!socialPreviewCookieMatches(cookie)) notFound();
  const dateParam = Array.isArray(params.date) ? params.date[0] : params.date;
  const date = dateParam || todayJerusalem();
  const payload = await listSocialCandidates(date);

  return (
    <div style={{ display: "grid", gap: 20, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, fontSize: 28 }}>Social candidates</h1>
        <p className="muted" style={{ margin: "8px 0 0" }}>
          {payload.date} · {payload.timezone} · {payload.candidates.length} ready to post
        </p>
      </div>
      {payload.candidates.length === 0 ? (
        <div className="card" style={{ padding: 20 }}>
          No templates have enough real data for this day.
        </div>
      ) : (
        payload.candidates.map((item) => (
          <article key={`${item.template_id}:${item.entity_id}`} className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <strong>{item.template_id}</strong>
              <span className="muted">
                {twitterWeightedLength(item.text)} / 280 · {item.entity_id}
              </span>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={new URL(item.image_url).pathname + new URL(item.image_url).search}
              referrerPolicy="no-referrer"
              alt={`${item.template_id} card`}
              width={1200}
              height={675}
              style={{ width: "100%", height: "auto", borderRadius: 16, background: "#07080b" }}
            />
            <pre
              style={{
                whiteSpace: "pre-wrap",
                margin: 0,
                fontFamily: "inherit",
                lineHeight: 1.45,
              }}
            >
              {item.text}
            </pre>
            {item.poll_options ? (
              <p className="muted" style={{ margin: 0 }}>
                Poll: {item.poll_options.join(" / ")} · reply link {item.link}
              </p>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                {item.link}
              </p>
            )}
            <pre
              className="muted"
              style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap", overflowX: "auto" }}
            >
              {JSON.stringify(item.source_facts, null, 2)}
            </pre>
          </article>
        ))
      )}
    </div>
  );
}
