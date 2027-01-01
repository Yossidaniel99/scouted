import { getSessionUser } from "@/lib/auth";
import { evaluateAchievementsForRequest } from "@/lib/achievements";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see trophies", 401);
  return Response.json(await evaluateAchievementsForRequest(user.id), {
    headers: { "cache-control": "no-store" },
  });
}
