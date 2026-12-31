import { getSessionUser } from "@/lib/auth";
import { isTrustedBrowserWrite, jsonError, readJsonBody } from "@/lib/http";
import {
  listNotifications,
  markNotificationsRead,
  unreadNotificationCount,
} from "@/lib/notifications";
import { webPushConfigured, webPushPublicKey } from "@/lib/web-push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return Response.json(
      { unread: 0, notifications: [], pushEnabled: webPushConfigured(), publicKey: null },
      { headers: { "cache-control": "no-store" } },
    );
  }
  const [unread, notifications] = await Promise.all([
    unreadNotificationCount(user.id),
    listNotifications(user.id),
  ]);
  return Response.json(
    {
      unread,
      notifications,
      pushEnabled: webPushConfigured(),
      publicKey: webPushPublicKey(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function POST(request: Request) {
  if (!isTrustedBrowserWrite(request)) return jsonError("Forbidden", 403);
  const user = await getSessionUser();
  if (!user) return jsonError("Sign in to update notifications", 401);
  const body = await readJsonBody<{ ids?: unknown }>(request);
  const ids = Array.isArray(body?.ids)
    ? body.ids.map((id) => Number(id)).filter((id) => Number.isInteger(id))
    : undefined;
  await markNotificationsRead(user.id, ids);
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
