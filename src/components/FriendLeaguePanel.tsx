"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

type LeagueCard = {
  id: number;
  name: string;
  inviteCode: string;
  inviteLink: string;
  owner: boolean;
  members: number;
};

export function FriendLeaguePanel({
  leagues,
  defaultCode = "",
}: {
  leagues: LeagueCard[];
  defaultCode?: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState(defaultCode);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/leagues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "League action failed");
        return;
      }
      setName("");
      setCode("");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Create a friend league</strong>
        <input
          className="input"
          value={name}
          maxLength={32}
          placeholder="Sunday XI"
          onChange={(event) => setName(event.target.value)}
        />
        <button type="button" className="lime-btn" disabled={busy} onClick={() => act({ action: "create", name })}>
          Create league
        </button>
      </div>
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Join with an invite code</strong>
        <input
          className="input"
          value={code}
          placeholder="ABCD2345"
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
        <button type="button" className="ghost-btn" disabled={busy} onClick={() => act({ action: "join", code })}>
          Join league
        </button>
      </div>
      {error && (
        <p className="down" style={{ margin: 0, fontWeight: 700 }}>
          {error}
        </p>
      )}
      {leagues.map((league) => (
        <div key={league.id} className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <Link href={`/leagues/${league.id}`}>
            <strong>{league.name}</strong>
          </Link>
          <div className="muted" style={{ fontSize: 13 }}>
            {league.members} scout{league.members === 1 ? "" : "s"} · code {league.inviteCode}
          </div>
          <div className="muted" style={{ fontSize: 12, wordBreak: "break-all" }}>
            {league.inviteLink}
          </div>
          <button
            type="button"
            className="ghost-btn"
            disabled={busy}
            onClick={() => act({ action: "leave", leagueId: league.id })}
          >
            Leave league
          </button>
        </div>
      ))}
    </div>
  );
}
