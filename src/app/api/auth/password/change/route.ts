import { cookies } from "next/headers";
import {
  AUTH_SESSION_COOKIES,
  getSessionUser,
  hitRateLimit,
  SESSION_COOKIE,
} from "@/lib/auth";
import { verifyAuthCsrf } from "@/lib/auth-csrf";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { changePassword, PasswordAuthError } from "@/lib/password-accounts";
import { hashToken } from "@/lib/session-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function currentTokenHash(): Promise<string | null> {
  const jar = await cookies();
  for (const name of AUTH_SESSION_COOKIES) {
    const token = jar.get(name)?.value;
    if (token) return hashToken(token);
  }
  const guest = jar.get(SESSION_COOKIE)?.value;
  return guest ? hashToken(guest) : null;
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const body = await readJsonBody<{
    currentPassword?: unknown;
    newPassword?: unknown;
    csrfToken?: unknown;
  }>(request);
  if (!verifyAuthCsrf(request, body?.csrfToken)) {
    return jsonError("Forbidden", 403);
  }
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to change your password", 401);
  const limited = await hitRateLimit(`password-change:${user.id}`, 8, 15 * 60 * 1000);
  if (limited) return jsonError("Too many password changes. Try later.", 429);

  try {
    await changePassword({
      userId: user.id,
      currentPassword: body?.currentPassword,
      newPassword: body?.newPassword,
      keepTokenHash: await currentTokenHash(),
    });
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof PasswordAuthError) {
      return jsonError(error.message, error.status);
    }
    throw error;
  }
}
