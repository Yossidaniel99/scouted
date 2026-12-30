import { cookies } from "next/headers";
import { deleteUserAccount } from "@/lib/accounts";
import {
  AUTH_SESSION_COOKIES,
  destroyCurrentSessions,
  getSessionUser,
  SESSION_COOKIE,
} from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to delete this account", 401);
  await destroyCurrentSessions();
  await deleteUserAccount(user.id);
  const jar = await cookies();
  const clear = { httpOnly: true, path: "/", maxAge: 0 };
  jar.set(SESSION_COOKIE, "", clear);
  for (const name of AUTH_SESSION_COOKIES) jar.set(name, "", clear);
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
