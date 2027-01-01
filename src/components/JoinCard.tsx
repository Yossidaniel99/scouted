"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SocialSignIn } from "@/components/SocialSignIn";
import { formatPlayMoney, STARTING_CASH } from "@/lib/format";
import type { EnabledProviders } from "@/lib/oauth-providers";

export function JoinCard({
  compact = false,
  nextPath = "/market",
  providers,
}: {
  compact?: boolean;
  nextPath?: string;
  providers?: EnabledProviders;
}) {
  const router = useRouter();
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const social = providers ?? {
    google: false,
    twitter: false,
    facebook: false,
    dev: false,
  };
  const showSocial =
    social.google || social.twitter || social.facebook || social.dev;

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
    <div
      id="play"
      className="card"
      style={{ padding: compact ? 16 : 18, display: "grid", gap: 12 }}
    >
      {showSocial ? (
        <>
          <div>
            <strong>Save your progress</strong>
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
              Sign in with Google, X, Facebook, or a username and password to
              keep this portfolio on any device.
            </p>
          </div>
          <SocialSignIn providers={social} callbackUrl={nextPath} />
        </>
      ) : (
        <div>
          <strong>Save your progress</strong>
          <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
            Create a username and password to keep this portfolio on any device.
          </p>
        </div>
      )}
      <a href="/signin" className="ghost-btn">
        Use a username and password
      </a>
      <div className="muted" style={{ fontSize: 12, textAlign: "center" }}>
        or play as a guest
      </div>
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
          {pending ? "Opening the market…" : `Play with ${formatPlayMoney(STARTING_CASH)} play money`}
        </button>
        {error ? (
          <p className="down" style={{ margin: 0, fontSize: 13 }}>
            {error}
          </p>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Free simulation. Play money only. Guest progress stays on this
            device until you sign in.
          </p>
        )}
      </form>
    </div>
  );
}
