"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { fetchAuthCsrfToken } from "@/lib/csrf-client";

export function PasswordAuthForm({
  nextPath = "/market",
  guest = false,
}: {
  nextPath?: string;
  guest?: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const csrfToken = await fetchAuthCsrfToken();
      const path =
        mode === "register"
          ? "/api/auth/password/register"
          : "/api/auth/password/login";
      const response = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password, csrfToken }),
      });
      const data = (await response.json()) as { error?: string; username?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not continue");
        return;
      }
      const signedInAs = data.username || username;
      setConfirm(`Signed in as ${signedInAs}`);
      sessionStorage.setItem("xi-signed-in", signedInAs);
      const join = nextPath.includes("?") ? "&" : "?";
      router.push(`${nextPath}${join}signedIn=1`);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          className="chip"
          data-active={mode === "signin" ? "true" : "false"}
          onClick={() => {
            setMode("signin");
            setError("");
          }}
        >
          Sign in
        </button>
        <button
          type="button"
          className="chip"
          data-active={mode === "register" ? "true" : "false"}
          onClick={() => {
            setMode("register");
            setError("");
          }}
        >
          Create account
        </button>
      </div>
      <form onSubmit={onSubmit} style={{ display: "grid", gap: 10 }}>
        <label htmlFor="username" className="muted" style={{ fontSize: 13 }}>
          Username
        </label>
        <input
          id="username"
          className="field"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          placeholder="e.g. nightscout"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <label htmlFor="password" className="muted" style={{ fontSize: 13 }}>
          Password
        </label>
        <input
          id="password"
          className="field"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete={mode === "register" ? "new-password" : "current-password"}
          maxLength={128}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button
          type="button"
          className="ghost-btn"
          onClick={() => setShowPassword((current) => !current)}
        >
          {showPassword ? "Hide password" : "Show password"}
        </button>
        {mode === "register" ? (
          <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
            Username: 3–20 letters, numbers, or underscores. Password: at least 8
            characters. There is no email reset. If you forget this password, it
            cannot be recovered unless you also link Google later.
          </p>
        ) : (
          <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
            Use the username and password for this football play-money account.
          </p>
        )}
        {guest && mode === "register" ? (
          <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.45 }}>
            Creating an account now keeps this guest portfolio.
          </p>
        ) : null}
        <button className="lime-btn" type="submit" disabled={pending}>
          {pending
            ? mode === "register"
              ? "Creating account…"
              : "Signing in…"
            : mode === "register"
              ? "Create account"
              : "Sign in"}
        </button>
        {confirm ? (
          <p className="up" style={{ margin: 0, fontSize: 13 }}>
            {confirm}
          </p>
        ) : null}
        {error ? (
          <p className="down" style={{ margin: 0, fontSize: 13 }}>
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
