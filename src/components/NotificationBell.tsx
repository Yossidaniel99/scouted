"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export function NotificationBell({ signedIn }: { signedIn: boolean }) {
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    async function load() {
      const response = await fetch("/api/notifications", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!cancelled) setUnread(Number(data.unread) || 0);
    }
    void load();
    const timer = window.setInterval(() => void load(), 60000);
    const onRefresh = () => void load();
    window.addEventListener("xi-notifications-refresh", onRefresh);
    window.addEventListener("xi-session-refresh", onRefresh);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("xi-notifications-refresh", onRefresh);
      window.removeEventListener("xi-session-refresh", onRefresh);
    };
  }, [signedIn]);

  if (!signedIn) return null;
  return (
    <Link
      href="/notifications"
      className="chip xi-bell"
      aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
    >
      <span aria-hidden>🔔</span>
      {unread > 0 ? <strong>{unread > 99 ? "99+" : unread}</strong> : null}
    </Link>
  );
}
