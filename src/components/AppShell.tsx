"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SessionUser } from "@/lib/auth";
import { formatPlayMoney, playMoneyTitle } from "@/lib/format";

const NAV = [
  { href: "/market", label: "Market" },
  { href: "/prospects", label: "Prospects" },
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
          <Link href="/" style={{ display: "flex", alignItems: "center", gap: 10 }}>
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
              }}
            >
              XI
            </span>
            <strong style={{ letterSpacing: "-0.03em", fontSize: 18 }}>Exchange XI</strong>
          </Link>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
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
            </nav>
            {user ? (
              <Link
                href="/portfolio"
                className="chip"
                style={{ color: "var(--gold)", borderColor: "#3a3320" }}
              >
                <span title={playMoneyTitle(user.cash)}>Cash {formatPlayMoney(user.cash)}</span> · {user.nickname}
              </Link>
            ) : (
              <Link href="/#play" className="chip" data-active="true">
                Play
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className="shell">{children}</main>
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
      <style>{`
        @media (min-width: 800px) {
          .desktop-nav { display: flex !important; }
        }
      `}</style>
    </>
  );
}
