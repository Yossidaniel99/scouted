"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPlayMoney, STARTING_CASH } from "@/lib/format";

export function GuestJoinForm({ nextPath = "/market?start=1" }: { nextPath?: string }) {
  const router = useRouter();
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/join", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nickname }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not join");
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: 10 }}>
      <label htmlFor="nickname" className="muted" style={{ fontSize: 13 }}>
        Pick a nickname — no password
      </label>
      <input
        id="nickname"
        className="field"
        name="nickname"
        autoComplete="nickname"
        maxLength={16}
        placeholder="e.g. nightscout"
        value={nickname}
        onChange={(event) => setNickname(event.target.value)}
      />
      <button className="lime-btn" type="submit" disabled={pending}>
        {pending
          ? "Opening the market…"
          : `Play now with ${formatPlayMoney(STARTING_CASH)} play money`}
      </button>
      {error ? (
        <p className="down" style={{ margin: 0, fontSize: 13 }}>
          {error}
        </p>
      ) : (
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          Free simulation. Play money only. Guest progress stays on this device
          until you sign in.
        </p>
      )}
    </form>
  );
}
