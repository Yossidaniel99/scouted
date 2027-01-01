import { cookies } from "next/headers";
import {
  createUserSession,
  hitRateLimit,
  NicknameTakenError,
  normalizeNickname,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth";
import { reservedNameError } from "@/lib/display-name";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: string }).code === "23505",
  );
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const body = await readJsonBody<{ nickname?: unknown }>(request);
  const nickname =
    typeof body?.nickname === "string" ? normalizeNickname(body.nickname) : null;
  if (!nickname) {
    return jsonError("Use 3–16 letters, numbers, or underscores", 400);
  }
  const reserved = reservedNameError(nickname);
  if (reserved) return jsonError(reserved, 409);

  const limited = await hitRateLimit("join:global", 2000, 60 * 60 * 1000);
  if (limited) return jsonError("The market is busy. Try again in a bit.", 429);

  try {
    const { user, token } = await createUserSession(nickname);
    const jar = await cookies();
    jar.set(SESSION_COOKIE, token, sessionCookieOptions());
    const { recordAnalyticsEvent } = await import("@/lib/analytics");
    await recordAnalyticsEvent({ kind: "join", userId: user.id, path: "/" }).catch(() => undefined);
    return Response.json(
      { nickname: user.nickname, cash: user.cash },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof NicknameTakenError || isUniqueViolation(error)) {
      return jsonError("That nickname is taken", 409);
    }
    throw error;
  }
}
