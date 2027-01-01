import { getSessionUser } from "@/lib/auth";
import { evaluateAchievements } from "@/lib/achievements";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to see trophies", 401);
  return Response.json(await evaluateAchievements(user.id), {
    headers: { "cache-control": "no-store" },
  });
}
