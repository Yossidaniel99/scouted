"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { UserAvatar } from "@/components/UserAvatar";
import type { SessionUser } from "@/lib/auth";
import { formatPct, formatPlayMoney, playMoneyTitle } from "@/lib/format";

export function HeaderBalance({ user }: { user: SessionUser }) {
  const [value, setValue] = useState(user.portfolioValue || user.cash);
  const [dayChangePct, setDayChangePct] = useState(user.dayChangePct || 0);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl);

  useEffect(() => {
    setValue(user.portfolioValue || user.cash);
    setDayChangePct(user.dayChangePct || 0);
    setDisplayName(user.displayName);
    setAvatarUrl(user.avatarUrl);
  }, [user.portfolioValue, user.cash, user.dayChangePct, user.displayName, user.avatarUrl]);

  useEffect(() => {
    async function refresh() {
      const response = await fetch("/api/me", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (data.user) {
        setValue(Number(data.user.portfolioValue ?? data.user.cash) || 0);
        setDayChangePct(Number(data.user.dayChangePct) || 0);
        if (data.user.displayName) setDisplayName(data.user.displayName);
        if (data.user.avatarUrl) setAvatarUrl(data.user.avatarUrl);
      } else if (data.portfolio) {
        setValue(Number(data.portfolio.totalValue) || 0);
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
      <span className="xi-cash" title={playMoneyTitle(value)}>
        {formatPlayMoney(value)}
      </span>
      <span
        className={`xi-day-change ${dayChangePct > 0 ? "up" : dayChangePct < 0 ? "down" : "muted"}`}
        style={{ fontSize: 11, fontWeight: 700 }}
      >
        {formatPct(dayChangePct)}
      </span>
      <span className="xi-name">{displayName}</span>
    </Link>
  );
}
