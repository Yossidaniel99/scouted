import { getSessionUser } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { markSeasonResultSeen } from "@/lib/seasons";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to continue", 401);
  const body = await readJsonBody<{ seasonId?: unknown }>(request);
  const seasonId = Number(body?.seasonId);
  if (!Number.isInteger(seasonId) || seasonId <= 0) return jsonError("Season required", 400);
  await markSeasonResultSeen(user.id, seasonId);
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
