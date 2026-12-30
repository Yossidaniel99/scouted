import { cookies } from "next/headers";
import { destroySession, SESSION_COOKIE } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  await destroySession(token);
  jar.set(SESSION_COOKIE, "", { ...{ httpOnly: true, path: "/" }, maxAge: 0 });
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
