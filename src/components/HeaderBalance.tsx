"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { UserAvatar } from "@/components/UserAvatar";
import type { SessionUser } from "@/lib/auth";
import { formatPlayMoney, playMoneyTitle } from "@/lib/format";

export function HeaderBalance({ user }: { user: SessionUser }) {
  const [cash, setCash] = useState(user.cash);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl);

  useEffect(() => {
    setCash(user.cash);
    setDisplayName(user.displayName);
    setAvatarUrl(user.avatarUrl);
  }, [user.cash, user.displayName, user.avatarUrl]);

  useEffect(() => {
    async function refresh() {
      const response = await fetch("/api/me", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (data.user) {
        setCash(Number(data.user.cash) || 0);
        if (data.user.displayName) setDisplayName(data.user.displayName);
        if (data.user.avatarUrl) setAvatarUrl(data.user.avatarUrl);
      }
    }
    const onRefresh = () => void refresh();
    window.addEventListener("xi-session-refresh", onRefresh);
    return () => window.removeEventListener("xi-session-refresh", onRefresh);
  }, []);

  return (
    <Link
      href="/profile"
      className="chip"
      style={{ color: "var(--gold)", borderColor: "#3a3320", gap: 8 }}
    >
      <UserAvatar src={avatarUrl} name={displayName} size={22} />
      <span className="xi-cash" title={playMoneyTitle(cash)}>
        {formatPlayMoney(cash)}
      </span>
      <span className="xi-name">{displayName}</span>
    </Link>
  );
}
