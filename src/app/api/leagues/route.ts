import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { createFriendLeague, joinFriendLeague, leaveFriendLeague, LeagueError, listFriendLeagues } from "@/lib/friend-leagues";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see friend leagues", 401);
  return Response.json(
    { leagues: await listFriendLeagues(user.id) },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to manage friend leagues", 401);
  const limited = await hitRateLimit(`leagues:${user.id}`, 20, 60 * 1000);
  if (limited) return jsonError("Slow down — too many league actions", 429);

  const body = await readJsonBody<{
    action?: unknown;
    name?: unknown;
    code?: unknown;
    leagueId?: unknown;
  }>(request);
  const action = typeof body?.action === "string" ? body.action : "";
  try {
    if (action === "create") {
      const name = typeof body?.name === "string" ? body.name : "";
      const created = await createFriendLeague(user.id, name);
      const { evaluateAchievements } = await import("@/lib/achievements");
      await evaluateAchievements(user.id).catch(() => undefined);
      return Response.json(created, {
        headers: { "cache-control": "no-store" },
      });
    }
    if (action === "join") {
      const code = typeof body?.code === "string" ? body.code : "";
      const joined = await joinFriendLeague(user.id, code);
      const { evaluateAchievements } = await import("@/lib/achievements");
      await evaluateAchievements(user.id).catch(() => undefined);
      return Response.json(joined, {
        headers: { "cache-control": "no-store" },
      });
    }
    if (action === "leave") {
      const leagueId = Number(body?.leagueId);
      if (!Number.isInteger(leagueId)) return jsonError("League required", 400);
      await leaveFriendLeague(user.id, leagueId);
      return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
    }
    return jsonError("Unknown league action", 400);
  } catch (error) {
    if (error instanceof LeagueError) return jsonError(error.message, error.status);
    throw error;
  }
}
