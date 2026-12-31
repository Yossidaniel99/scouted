import { getSessionUser } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import { savePushSubscription, webPushConfigured, webPushPublicKey } from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(
    { enabled: webPushConfigured(), publicKey: webPushPublicKey() },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  if (!webPushConfigured()) return jsonError("Web push is not configured", 503);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to enable alerts", 401);
  const body = await readJsonBody<{
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown };
  }>(request);
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : "";
  const p256dh = typeof body?.keys?.p256dh === "string" ? body.keys.p256dh : "";
  const auth = typeof body?.keys?.auth === "string" ? body.keys.auth : "";
  if (!endpoint || !p256dh || !auth) return jsonError("Invalid subscription", 400);
  await savePushSubscription({ userId: user.id, endpoint, p256dh, auth });
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
