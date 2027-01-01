import { getSessionUser } from "@/lib/auth";
import { clientIp, verifyAuthCsrf } from "@/lib/auth-csrf";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import {
  assertLoginAllowed,
  clearLoginFailures,
  recordLoginFailure,
} from "@/lib/login-guard";
import {
  authenticatePasswordAccount,
  createPasswordSession,
  GENERIC_LOGIN_ERROR,
  PasswordAuthError,
} from "@/lib/password-accounts";
import { setPasswordSessionCookie } from "@/lib/password-session";
import { validateUsername } from "@/lib/username";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const usernameRaw = typeof body?.username === "string" ? body.username : "";
  const parsed = validateUsername(usernameRaw);
  const normalized = parsed.ok
    ? parsed.normalized
    : usernameRaw.trim().toLowerCase().slice(0, 64) || "invalid";
  const ip = clientIp(request);
  const locked = await assertLoginAllowed(normalized, ip);
  if (locked.locked) {
    return jsonError("Too many sign-in attempts. Try again later.", 429);
  }

  try {
    const user = await authenticatePasswordAccount({
      username: body?.username,
      password: body?.password,
    });
    await clearLoginFailures(user.username.toLowerCase(), ip);
    const guest = await getSessionUser();
    const token = await createPasswordSession(user.id);
    await setPasswordSessionCookie(request, token);
    return Response.json(
      {
        ok: true,
        username: user.username,
        switchedFromGuest: Boolean(guest?.isGuest && guest.id !== user.id),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof PasswordAuthError) {
      await recordLoginFailure(normalized, ip);
      return jsonError(GENERIC_LOGIN_ERROR, 401);
    }
    throw error;
  }
}
