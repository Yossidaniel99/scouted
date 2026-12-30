import { cookies } from "next/headers";
import {
  AUTH_SESSION_COOKIES,
  destroyCurrentSessions,
  SESSION_COOKIE,
} from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  await destroyCurrentSessions();
  const jar = await cookies();
  const clear = { httpOnly: true, path: "/", maxAge: 0 };
  jar.set(SESSION_COOKIE, "", clear);
  for (const name of AUTH_SESSION_COOKIES) jar.set(name, "", clear);
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
