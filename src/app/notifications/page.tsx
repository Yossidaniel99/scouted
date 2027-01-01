import { NotificationCenter } from "@/components/NotificationCenter";
import { JoinCard } from "@/components/JoinCard";
import { getSessionUser } from "@/lib/auth";
import { listNotifications } from "@/lib/notifications";
import { enabledOAuthProviders } from "@/lib/oauth-providers";
import { webPushConfigured, webPushPublicKey } from "@/lib/web-push";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  const user = await getSessionUser();
  if (!user) {
    return (
      <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Notifications</h1>
        <JoinCard nextPath="/notifications" providers={enabledOAuthProviders()} />
      </div>
    );
  }
  const notifications = await listNotifications(user.id);
  return (
    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
      <div>
        <h1 style={{ margin: 0, letterSpacing: "-0.04em" }}>Notifications</h1>
        <p className="muted" style={{ margin: "6px 0 0", lineHeight: 1.5 }}>
          Price moves of 5% or more, stored match events for football players you hold, season
          results, streak reminders, and Daily Calls scores.
        </p>
      </div>
      <NotificationCenter
        initial={notifications}
        pushEnabled={webPushConfigured()}
        publicKey={webPushPublicKey()}
      />
    </div>
  );
}
