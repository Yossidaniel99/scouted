import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { DailyCallError, readDailyCallsState, submitDailyCall } from "@/lib/daily-calls";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  return Response.json(await readDailyCallsState(user?.id ?? null), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to make Daily Calls", 401);
  const limited = await hitRateLimit(`calls:${user.id}`, 20, 60 * 1000);
  if (limited) return jsonError("Slow down", 429);
  const body = await readJsonBody<{ playerIds?: unknown }>(request);
  const playerIds = Array.isArray(body?.playerIds)
    ? body.playerIds.filter((id): id is string => typeof id === "string")
    : [];
  try {
    const saved = await submitDailyCall(user.id, playerIds);
    const { evaluateAchievements } = await import("@/lib/achievements");
    await evaluateAchievements(user.id).catch(() => undefined);
    const { recordPlayDay } = await import("@/lib/play-streak");
    await recordPlayDay(user.id, "daily_call").catch(() => undefined);
    const { recordAnalyticsEvent } = await import("@/lib/analytics");
    await recordAnalyticsEvent({ kind: "daily_call_submit", userId: user.id, path: "/calls" }).catch(() => undefined);
    return Response.json(
      { saved, state: await readDailyCallsState(user.id) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof DailyCallError) return jsonError(error.message, error.status);
    throw error;
  }
}
