import { getSessionUser, hitRateLimit } from "@/lib/auth";
import { verifyAuthCsrf } from "@/lib/auth-csrf";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { PasswordAuthError, setUsernamePassword } from "@/lib/password-accounts";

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
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to set a username and password", 401);
  if (user.isGuest) {
    return jsonError("Create an account from the sign-in page", 400);
  }
  const limited = await hitRateLimit(`password-set:${user.id}`, 8, 15 * 60 * 1000);
  if (limited) return jsonError("Too many attempts. Try later.", 429);

  try {
    const updated = await setUsernamePassword({
      userId: user.id,
      username: body?.username,
      password: body?.password,
    });
    return Response.json(
      { ok: true, username: updated.username },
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
