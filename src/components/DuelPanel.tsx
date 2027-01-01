"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPct } from "@/lib/format";
import type { DuelView } from "@/lib/duels";

export function DuelPanel({
  duels,
  defaultCode = "",
  joinPrimary = false,
  shareCode,
  shareLink,
}: {
  duels: DuelView[];
  defaultCode?: string;
  joinPrimary?: boolean;
  shareCode?: string;
  shareLink?: string;
}) {
  const router = useRouter();
  const [code, setCode] = useState(defaultCode);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/duels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Duel action failed");
        return;
      }
      if (data.id) router.push(`/duels/${data.id}`);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Create a weekly duel</strong>
        <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
          You get a 4-letter code. A friend joins and you compare play-money portfolio return
          from Monday to Sunday, Israel time. Bonus cash is excluded. No wager, no prize.
        </p>
        <button type="button" className="lime-btn" disabled={busy} onClick={() => void act({ action: "create" })}>
          Create duel
        </button>
      </div>
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Join with a code</strong>
        <input
          className="input"
          value={code}
          maxLength={4}
          placeholder="ABCD"
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
        <button
          type="button"
          className={joinPrimary ? "lime-btn" : "ghost-btn"}
          disabled={busy || code.trim().length !== 4}
          onClick={() => void act({ action: "join", code })}
        >
          Join duel
        </button>
      </div>
      {shareCode ? (
        <div className="card" style={{ padding: 16, display: "grid", gap: 8 }}>
          <strong>Invite {shareCode}</strong>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              const text = shareLink ?? shareCode;
              void navigator.clipboard?.writeText(text);
            }}
          >
            Copy invite
          </button>
          {typeof navigator !== "undefined" && "share" in navigator ? (
            <button
              type="button"
              className="lime-btn"
              onClick={() => {
                void navigator.share?.({
                  title: "Exchange XI duel",
                  text: `Join my Exchange XI duel with code ${shareCode}`,
                  url: shareLink,
                });
              }}
            >
              Share invite
            </button>
          ) : null}
        </div>
      ) : null}
      {error && <p className="down">{error}</p>}
      {duels.map((duel) => (
        <Link key={duel.id} href={`/duels/${duel.id}`} className="card" style={{ padding: 16, display: "grid", gap: 6 }}>
          <strong>
            {duel.creator.displayName} vs {duel.opponent?.displayName ?? "waiting"}
          </strong>
          <span className="muted" style={{ fontSize: 13 }}>
            {duel.weekKey} · {duel.status}
            {duel.creator.returnPct != null ? ` · ${formatPct(duel.creator.returnPct)}` : ""}
            {duel.opponent?.returnPct != null ? ` vs ${formatPct(duel.opponent.returnPct)}` : ""}
          </span>
        </Link>
      ))}
    </div>
  );
}
