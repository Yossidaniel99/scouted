import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { createDuel, DuelError, joinDuel, listDuels } from "@/lib/duels";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see duels", 401);
  return Response.json({ duels: await listDuels(user.id) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to duel", 401);
  const limited = await hitRateLimit(`duels:${user.id}`, 20, 60 * 1000);
  if (limited) return jsonError("Slow down", 429);
  const body = await readJsonBody<{ action?: unknown; code?: unknown }>(request);
  const action = typeof body?.action === "string" ? body.action : "";
  try {
    if (action === "create") {
      const duel = await createDuel(user.id);
      const { evaluateAchievements } = await import("@/lib/achievements");
      await evaluateAchievements(user.id).catch(() => undefined);
      const { recordAnalyticsEvent } = await import("@/lib/analytics");
      await recordAnalyticsEvent({ kind: "duel_create", userId: user.id, path: "/duels" }).catch(() => undefined);
      return Response.json(duel, { headers: { "cache-control": "no-store" } });
    }
    if (action === "join") {
      const code = typeof body?.code === "string" ? body.code : "";
      const duel = await joinDuel(user.id, code);
      const { evaluateAchievements } = await import("@/lib/achievements");
      await evaluateAchievements(user.id).catch(() => undefined);
      const { recordAnalyticsEvent } = await import("@/lib/analytics");
      await recordAnalyticsEvent({ kind: "duel_join", userId: user.id, path: "/duels" }).catch(() => undefined);
      return Response.json(duel, { headers: { "cache-control": "no-store" } });
    }
    return jsonError("Unknown duel action", 400);
  } catch (error) {
    if (error instanceof DuelError) return jsonError(error.message, error.status);
    throw error;
  }
}
