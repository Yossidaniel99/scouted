import Link from "next/link";

const TABS = [
  { href: "/leaderboard", id: "all", label: "All-time" },
  { href: "/leaderboard?board=weekly", id: "weekly", label: "Weekly" },
  { href: "/leaderboard?board=monthly", id: "monthly", label: "Monthly" },
  { href: "/leaderboard?board=division", id: "division", label: "Division" },
  { href: "/leagues", id: "friends", label: "Friends" },
  { href: "/calls", id: "calls", label: "Calls" },
  { href: "/duels", id: "duels", label: "Duels" },
] as const;

export function CompetitionNav({ current }: { current: (typeof TABS)[number]["id"] }) {
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {TABS.map((tab) => (
        <Link key={tab.id} href={tab.href} className="chip" data-active={current === tab.id ? "true" : "false"}>
          {tab.label}
        </Link>
      ))}
    </div>
  );
}
