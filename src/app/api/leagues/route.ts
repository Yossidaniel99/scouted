import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { createFriendLeague, joinFriendLeague, leaveFriendLeague, LeagueError, listFriendLeagues } from "@/lib/friend-leagues";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { ensureCompetitionState } from "@/lib/seasons";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see friend leagues", 401);
  await ensureCompetitionState().catch(() => undefined);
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
      return Response.json(await createFriendLeague(user.id, name), {
        headers: { "cache-control": "no-store" },
      });
    }
    if (action === "join") {
      const code = typeof body?.code === "string" ? body.code : "";
      return Response.json(await joinFriendLeague(user.id, code), {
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
