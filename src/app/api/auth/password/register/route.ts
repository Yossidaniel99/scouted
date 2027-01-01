import {
  createPasswordSession,
  PasswordAuthError,
  registerPasswordAccount,
} from "@/lib/password-accounts";
import { setPasswordSessionCookie } from "@/lib/password-session";
import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { clientIp, verifyAuthCsrf } from "@/lib/auth-csrf";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error as { code?: string }).code === "23505",
  );
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const body = await readJsonBody<{
    username?: unknown;
    password?: unknown;
    csrfToken?: unknown;
  }>(request);
  if (!verifyAuthCsrf(request, body?.csrfToken)) {
    return jsonError("Forbidden", 403);
  }

  const ip = clientIp(request);
  const limited = await hitRateLimit(`register:${ip}`, 8, 15 * 60 * 1000);
  if (limited) return jsonError("Too many accounts from this network. Try later.", 429);

  const current = await getSessionUser();
  if (current && !current.isGuest) {
    return jsonError("You are already signed in", 409);
  }

  try {
    const created = await registerPasswordAccount({
      username: body?.username,
      password: body?.password,
      guestUserId: current?.isGuest ? current.id : null,
    });
    const token = await createPasswordSession(created.user.id);
    await setPasswordSessionCookie(request, token);
    return Response.json(
      {
        ok: true,
        username: created.user.username,
        linkedGuest: created.linkedGuest,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PasswordAuthError) {
      return jsonError(error.message, error.status);
    }
    if (isUniqueViolation(error)) {
      return jsonError("That username is taken", 409);
    }
    throw error;
  }
}
