"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CelebrationHost } from "@/components/CelebrationHost";
import { NotificationBell } from "@/components/NotificationBell";
import { PwaRegister } from "@/components/PwaRegister";
import { HeaderBalance } from "@/components/HeaderBalance";
import { SignedInBanner } from "@/components/SignedInBanner";
import type { SessionUser } from "@/lib/auth";

const NAV = [
  { href: "/market", label: "Market" },
  { href: "/calls", label: "Calls" },
  { href: "/scout", label: "Scout" },
  { href: "/duels", label: "Duels" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/leaderboard", label: "Ranks" },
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
        <div className="xi-header-bar">
          <Link href="/" className="xi-header-brand">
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
          <div className="xi-header-actions">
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
              <HeaderBalance user={user} />
            ) : (
              <Link href="/signin" className="chip" data-active="true">
                Play
              </Link>
            )}
          </div>
        </div>
      </header>
      <SignedInBanner
        signedIn={Boolean(user && !user.isGuest)}
        label={user && !user.isGuest ? user.displayName : null}
      />
      <main className="shell">{children}</main>
      <footer className="shell" style={{ paddingTop: 0, paddingBottom: 120 }}>
        <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
          Play money only · 18+ ·{" "}
          <Link href="/privacy" className="tap-link">Privacy</Link>
          {" · "}
          <Link href="/terms" className="tap-link">Terms</Link>
          {" · "}
          <Link href="/data-deletion" className="tap-link">Data deletion</Link>
          {" · "}
          <a href="mailto:support@exchangexi.com" className="tap-link">Contact</a>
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
