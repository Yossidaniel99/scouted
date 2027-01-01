"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { NotificationView } from "@/lib/notifications";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function NotificationCenter({
  initial,
  pushEnabled,
  publicKey,
}: {
  initial: NotificationView[];
  pushEnabled: boolean;
  publicKey: string | null;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function markAll() {
    await fetch("/api/notifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    setItems((current) => current.map((item) => ({ ...item, readAt: item.readAt ?? new Date().toISOString() })));
    window.dispatchEvent(new Event("xi-notifications-refresh"));
    router.refresh();
  }

  async function enablePush() {
    if (!pushEnabled || !publicKey) {
      setPushNote("Web push stays off until VAPID keys are set on the server.");
      return;
    }
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setPushNote("This browser does not support web push.");
      return;
    }
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setPushNote("Alerts stay in this inbox until you allow notifications.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = subscription.toJSON();
      const response = await fetch("/api/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setPushNote(data.error ?? "Could not save this device for alerts.");
        return;
      }
      setPushNote("Match and price alerts are on for this device.");
    } catch {
      setPushNote("Could not enable alerts on this device.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="ghost-btn" onClick={() => void markAll()}>
          Mark all read
        </button>
        <button type="button" className="lime-btn" disabled={busy} onClick={() => void enablePush()}>
          Enable alerts
        </button>
      </div>
      {pushNote && (
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {pushNote}
        </p>
      )}
      {items.length === 0 ? (
        <p className="muted">No notifications yet.</p>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {items.map((item) => {
            const content = (
              <div
                className="card"
                style={{
                  padding: 14,
                  display: "grid",
                  gap: 4,
                  borderColor: item.readAt ? undefined : "var(--lime)",
                }}
              >
                <strong>{item.title}</strong>
                <span className="muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
                  {item.body}
                </span>
                <span className="muted" style={{ fontSize: 12 }}>
                  {new Date(item.createdAt).toLocaleString("en-GB", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            );
            return item.href ? (
              <Link key={item.id} href={item.href}>
                {content}
              </Link>
            ) : (
              <div key={item.id}>{content}</div>
            );
          })}
        </div>
      )}
    </div>
  );
}
