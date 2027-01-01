import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { claimStreak, readStreak } from "@/lib/streak";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see your streak", 401);
  const timeZone = new URL(request.url).searchParams.get("tz");
  const streak = await readStreak(user.id, timeZone);
  const { readPlayStreak } = await import("@/lib/play-streak");
  const play = await readPlayStreak(user.id).catch(() => null);
  if (play && play.streakCount > 0 && !play.playedToday) {
    const { insertNotification } = await import("@/lib/notifications");
    await insertNotification({
      userId: user.id,
      kind: "streak_reminder",
      title: "Play streak is waiting",
      body: "Submit Daily Calls or make a trade to keep your play streak.",
      href: "/calls",
      dedupeKey: `streak:${play.todayKey}`,
    }).catch(() => undefined);
  }
  return Response.json(streak, {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to claim a streak", 401);
  const limited = await hitRateLimit(`streak:${user.id}`, 8, 60 * 1000);
  if (limited) return jsonError("Slow down", 429);
  const body = await readJsonBody<{ timeZone?: unknown }>(request);
  try {
    const result = await claimStreak(
      user.id,
      typeof body?.timeZone === "string" ? body.timeZone : null,
    );
    const { scheduleStandingsRefresh } = await import("@/lib/standings-refresh");
    scheduleStandingsRefresh("streak");
    const { sql } = await import("@/lib/db");
    await sql(
      `update notifications
       set read_at = now()
       where user_id = $1 and kind = 'streak_reminder' and read_at is null`,
      [user.id],
    ).catch(() => undefined);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Claim failed", 400);
  }
}
