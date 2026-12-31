import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { isFormationId } from "@/lib/lineup";
import { setUserFormation } from "@/lib/lineup-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Pick a nickname to set a formation", 401);

  const limited = await hitRateLimit(`formation:${user.id}`, 30, 60 * 1000);
  if (limited) return jsonError("Slow down — too many formation changes", 429);

  const body = await readJsonBody<{ formation?: unknown }>(request);
  const formation = typeof body?.formation === "string" ? body.formation : "";
  if (!isFormationId(formation)) return jsonError("Choose 4-3-3, 4-4-2, or 3-5-2", 400);

  try {
    const saved = await setUserFormation(user.id, formation);
    return Response.json({ formation: saved }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not switch formation";
    return jsonError(message, 400);
  }
}
