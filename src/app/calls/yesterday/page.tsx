import { ShareBestCall } from "@/components/ShareBestCall";
import { YesterdayBestCallCard } from "@/components/YesterdayBestCallCard";
import { getSessionUser } from "@/lib/auth";
import { readDailyCallsState } from "@/lib/daily-calls";
import { siteUrl } from "@/lib/legal";
import { readYesterdayBestCall } from "@/lib/yesterday-best-call";
import { personalYesterdaySummary } from "@/lib/yesterday-personal";
import { ensureRefreshLoop } from "@/lib/refresh";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const reveal = await readYesterdayBestCall();
  const title =
    reveal.status === "ready" && reveal.best
      ? `Yesterday's best call: ${reveal.best.shortName}`
      : "Yesterday's best call";
  const image = `${siteUrl()}/api/calls/card`;
  return {
    title,
    description: "The rarest successful Daily Call from the last scored day on Exchange XI.",
    openGraph: {
      title,
      images: [{ url: image, width: 1200, height: 675 }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      images: [image],
    },
  };
}

export default async function YesterdayBestCallPage() {
  ensureRefreshLoop();
  const user = await getSessionUser();
  const [reveal, calls] = await Promise.all([
    readYesterdayBestCall(),
    user ? readDailyCallsState(user.id).catch(() => null) : Promise.resolve(null),
  ]);
  const personal = personalYesterdaySummary(calls?.previous ?? null);
  const shareUrl = `${siteUrl()}/calls/yesterday`;
  return (
    <div style={{ display: "grid", gap: 16, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Yesterday&apos;s best call</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          The rarest successful Daily Call from {reveal.callDay}. Human callers only.
        </p>
      </div>
      {personal ? (
        <section className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong style={{ fontSize: 20 }}>{personal}</strong>
          {calls?.previous?.picks.map((pick) => (
            <div key={pick.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{pick.shortName}</span>
              <span className={pick.correct ? "up" : "muted"}>
                {pick.correct ? "Rose" : pick.correct === false ? "No rise" : "Pending"}
                {pick.points != null ? ` · ${pick.points} pts` : ""}
              </span>
            </div>
          ))}
        </section>
      ) : null}
      <YesterdayBestCallCard reveal={reveal} />
      {reveal.status === "ready" && reveal.best ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/api/calls/card"
            alt="Yesterday's best call card"
            width={1200}
            height={675}
            className="xi-share-preview"
          />
          <ShareBestCall url={shareUrl} title="Yesterday's best call on Exchange XI" />
        </>
      ) : (
        <p className="muted">
          {reveal.status === "waiting"
            ? "Yesterday's calls are waiting on tonight's close."
            : "No human Daily Calls scored yesterday. Check back after the next close."}
        </p>
      )}
    </div>
  );
}
