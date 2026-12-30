import { cookies } from "next/headers";
import { createOAuthSession, resolveOAuthSignIn } from "@/lib/accounts";
import {
  AUTH_SESSION_COOKIES,
  getSessionUser,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/auth";
import { enabledOAuthProviders } from "@/lib/oauth-providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!enabledOAuthProviders().dev) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    name?: string;
    provider?: "google" | "twitter" | "facebook" | "dev";
  };
  const guest = await getSessionUser();
  const resolved = await resolveOAuthSignIn({
    guestUserId: guest?.id ?? null,
    profile: {
      provider: body.provider ?? "dev",
      providerAccountId: `dev-${(body.name ?? "DemoScout").toLowerCase()}`,
      email: "demo.scout@example.com",
      name: body.name ?? "Demo Scout",
      image: null,
    },
  });
  const token = await createOAuthSession(resolved.user.id);
  const jar = await cookies();
  jar.set(AUTH_SESSION_COOKIES[0], token, sessionCookieOptions());
  jar.set(SESSION_COOKIE, "", { ...sessionCookieOptions(), maxAge: 0 });
  return Response.json({
    ok: true,
    user: resolved.user,
    linkedGuest: resolved.linkedGuest,
    restoredExisting: resolved.restoredExisting,
  });
}
