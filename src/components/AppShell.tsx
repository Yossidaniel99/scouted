"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CelebrationHost } from "@/components/CelebrationHost";
import { NotificationBell } from "@/components/NotificationBell";
import { PwaRegister } from "@/components/PwaRegister";
import { UserAvatar } from "@/components/UserAvatar";
import type { SessionUser } from "@/lib/auth";
import { formatPlayMoney, playMoneyTitle } from "@/lib/format";

const NAV = [
  { href: "/market", label: "Market" },
  { href: "/scout", label: "Scout" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/leaderboard", label: "Ranks" },
  { href: "/methodology", label: "Model" },
];

export function AppShell({
  user,
  children,
}: {
  user: SessionUser | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  return (
    <>
      <header className="shell" style={{ paddingBottom: 0 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            minHeight: 48,
          }}
        >
          <Link href="/" style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span
              aria-hidden
              style={{
                width: 28,
                height: 28,
                borderRadius: 9,
                background: "var(--lime)",
                color: "var(--lime-ink)",
                display: "grid",
                placeItems: "center",
                fontWeight: 800,
                fontSize: 11,
                flex: "0 0 auto",
              }}
            >
              XI
            </span>
            <strong className="xi-brand" style={{ letterSpacing: "-0.03em", fontSize: 18 }}>
              Exchange XI
            </strong>
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <nav
              className="desktop-nav"
              style={{ display: "none", gap: 14, color: "var(--muted)", fontSize: 14 }}
            >
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  style={{
                    color: pathname.startsWith(item.href) ? "var(--lime)" : "var(--muted)",
                    fontWeight: 600,
                  }}
                >
                  {item.label}
                </Link>
              ))}
              <Link
                href="/prospects"
                style={{
                  color: pathname.startsWith("/prospects") ? "var(--lime)" : "var(--muted)",
                  fontWeight: 600,
                }}
              >
                Prospects
              </Link>
            </nav>
            <PwaRegister />
            <NotificationBell signedIn={Boolean(user)} />
            {user ? (
              <Link
                href="/profile"
                className="chip"
                style={{ color: "var(--gold)", borderColor: "#3a3320", gap: 8 }}
              >
                <UserAvatar src={user.avatarUrl} name={user.displayName} size={22} />
                <span className="xi-cash" title={playMoneyTitle(user.cash)}>
                  {formatPlayMoney(user.cash)}
                </span>
                <span className="xi-name">{user.displayName}</span>
              </Link>
            ) : (
              <Link href="/signin" className="chip" data-active="true">
                Play
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className="shell">{children}</main>
      <footer className="shell" style={{ paddingTop: 0, paddingBottom: 120 }}>
        <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
          Play money only · 18+ ·{" "}
          <Link href="/privacy">Privacy</Link>
          {" · "}
          <Link href="/terms">Terms</Link>
          {" · "}
          <Link href="/data-deletion">Data deletion</Link>
          {" · "}
          <a href="mailto:support@exchangexi.com">Contact</a>
        </p>
      </footer>
      <nav className="bottom-nav" aria-label="Primary">
        {NAV.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            data-active={pathname.startsWith(item.href) ? "true" : "false"}
          >
            <span>{item.label}</span>
          </Link>
        ))}
      </nav>
      <CelebrationHost />
      <style>{`
        @media (min-width: 800px) {
          .desktop-nav { display: flex !important; }
          footer.shell { padding-bottom: 32px !important; }
        }
      `}</style>
    </>
  );
}
