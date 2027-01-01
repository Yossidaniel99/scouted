"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";
import type { EnabledProviders } from "@/lib/oauth-providers";

const LABELS: Record<"google" | "twitter" | "facebook", string> = {
  google: "Continue with Google",
  twitter: "Continue with X",
  facebook: "Continue with Facebook",
};

export function SocialSignIn({
  providers,
  callbackUrl = "/market",
}: {
  providers: EnabledProviders;
  callbackUrl?: string;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const items = (["google", "twitter", "facebook"] as const).filter(
    (id) => providers[id],
  );

  async function start(provider: "google" | "twitter" | "facebook") {
    setPending(provider);
    setError("");
    try {
      const join = callbackUrl.includes("?") ? "&" : "?";
      await signIn(provider, { callbackUrl: `${callbackUrl}${join}signedIn=1` });
    } catch {
      setError("Could not start sign-in. Try again.");
      setPending(null);
    }
  }

  async function startDev() {
    setPending("dev");
    setError("");
    try {
      const response = await fetch("/api/auth/dev-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Demo Scout", provider: "dev" }),
      });
      if (!response.ok) {
        setError("Demo sign-in failed");
        return;
      }
      window.location.href = callbackUrl;
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(null);
    }
  }

  if (items.length === 0 && !providers.dev) return null;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      {items.map((id) => (
        <button
          key={id}
          type="button"
          className="ghost-btn"
          disabled={pending !== null}
          onClick={() => start(id)}
        >
          {pending === id ? "Redirecting…" : LABELS[id]}
        </button>
      ))}
      {providers.dev ? (
        <button
          type="button"
          className="ghost-btn"
          disabled={pending !== null}
          onClick={startDev}
        >
          {pending === "dev" ? "Signing in…" : "Continue with demo account"}
        </button>
      ) : null}
      {error ? (
        <p className="down" style={{ margin: 0, fontSize: 13 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
