import { asNumber, sql } from "./db";

export function webPushConfigured(): boolean {
  return Boolean(
    process.env.WEB_PUSH_PUBLIC_KEY?.trim() &&
      process.env.WEB_PUSH_PRIVATE_KEY?.trim() &&
      process.env.WEB_PUSH_SUBJECT?.trim(),
  );
}

export function webPushPublicKey(): string | null {
  const key = process.env.WEB_PUSH_PUBLIC_KEY?.trim() ?? "";
  return key || null;
}

export async function savePushSubscription(input: {
  userId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<void> {
  await sql(
    `insert into push_subscriptions (user_id, endpoint, p256dh, auth)
     values ($1, $2, $3, $4)
     on conflict (endpoint) do update set
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth`,
    [input.userId, input.endpoint, input.p256dh, input.auth],
  );
}

export async function sendPushToUser(
  userId: number,
  payload: { title: string; body: string; href: string },
): Promise<void> {
  if (!webPushConfigured()) return;
  const webpush = await import("web-push");
  webpush.setVapidDetails(
    process.env.WEB_PUSH_SUBJECT!.trim(),
    process.env.WEB_PUSH_PUBLIC_KEY!.trim(),
    process.env.WEB_PUSH_PRIVATE_KEY!.trim(),
  );
  const rows = await sql<{ endpoint: string; p256dh: string; auth: string }>(
    "select endpoint, p256dh, auth from push_subscriptions where user_id = $1",
    [userId],
  );
  for (const row of rows) {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        JSON.stringify(payload),
      );
    } catch (error) {
      const status = typeof error === "object" && error && "statusCode" in error ? Number(error.statusCode) : 0;
      if (status === 404 || status === 410) {
        await sql("delete from push_subscriptions where endpoint = $1", [row.endpoint]);
      }
    }
  }
}

export async function countPushSubscriptions(userId: number): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from push_subscriptions where user_id = $1",
    [userId],
  );
  return asNumber(rows[0]?.cnt ?? 0);
}
