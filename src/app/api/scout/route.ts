import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { readDailyScout, revealDailyScout } from "@/lib/daily-scout";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to use daily scout", 401);
  const timeZone = new URL(request.url).searchParams.get("tz");
  return Response.json(await readDailyScout(user.id, timeZone), {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to use daily scout", 401);
  const limited = await hitRateLimit(`scout:${user.id}`, 10, 60 * 1000);
  if (limited) return jsonError("Slow down", 429);
  const body = await readJsonBody<{ timeZone?: unknown }>(request);
  const timeZone = typeof body?.timeZone === "string" ? body.timeZone : null;
  try {
    return Response.json(await revealDailyScout(user.id, timeZone), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Scout failed", 400);
  }
}
