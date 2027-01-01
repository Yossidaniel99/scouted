"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SocialSignIn } from "@/components/SocialSignIn";
import { fetchAuthCsrfToken } from "@/lib/csrf-client";
import type { EnabledProviders } from "@/lib/oauth-providers";

export function AccountSecurity({
  username,
  hasPassword,
  hasGoogle,
  providers,
}: {
  username: string | null;
  hasPassword: boolean;
  hasGoogle: boolean;
  providers: EnabledProviders;
}) {
  const router = useRouter();
  const [newUsername, setNewUsername] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function setCredentials(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      const csrfToken = await fetchAuthCsrfToken();
      const response = await fetch("/api/auth/password/set", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: newUsername,
          password,
          csrfToken,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not save username and password");
        return;
      }
      setMessage("Username and password saved");
      setPassword("");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function updatePassword(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      const csrfToken = await fetchAuthCsrfToken();
      const response = await fetch("/api/auth/password/change", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword: nextPassword,
          csrfToken,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not change password");
        return;
      }
      setMessage("Password changed");
      setCurrentPassword("");
      setNextPassword("");
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <strong>Sign-in methods</strong>
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
        {username
          ? `Username: ${username}`
          : "This account does not have a username yet."}
      </p>
      <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
        {hasGoogle ? "Google is linked." : "Google is not linked."}
      </p>

      {!hasPassword ? (
        <form onSubmit={setCredentials} style={{ display: "grid", gap: 10 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
            Optionally add a username and password so you can sign in without
            Google. There is no email reset. If you forget the password, it
            cannot be recovered unless Google stays linked.
          </p>
          <input
            className="field"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            maxLength={20}
            placeholder="Username"
            value={newUsername}
            onChange={(event) => setNewUsername(event.target.value)}
          />
          <input
            className="field"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            maxLength={128}
            minLength={8}
            placeholder="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Use at least 8 characters.
          </p>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setShowPassword((current) => !current)}
          >
            {showPassword ? "Hide password" : "Show password"}
          </button>
          <button className="lime-btn" type="submit" disabled={pending}>
            Save username and password
          </button>
        </form>
      ) : (
        <form onSubmit={updatePassword} style={{ display: "grid", gap: 10 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Change password. Your current password is required.
          </p>
          <input
            className="field"
            name="currentPassword"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            maxLength={128}
            placeholder="Current password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          <input
            className="field"
            name="newPassword"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            maxLength={128}
            minLength={8}
            placeholder="New password"
            value={nextPassword}
            onChange={(event) => setNextPassword(event.target.value)}
          />
          <p className="muted" style={{ margin: 0, fontSize: 12 }}>
            Use at least 8 characters.
          </p>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setShowPassword((current) => !current)}
          >
            {showPassword ? "Hide password" : "Show password"}
          </button>
          <button className="lime-btn" type="submit" disabled={pending}>
            Change password
          </button>
        </form>
      )}

      {!hasGoogle ? (
        <div style={{ display: "grid", gap: 8 }}>
          <p className="muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.45 }}>
            Optionally link Google so you can recover this football account if
            you forget the password.
          </p>
          {providers.google ? (
            <SocialSignIn
              providers={{
                ...providers,
                twitter: false,
                facebook: false,
                dev: false,
              }}
              callbackUrl="/profile"
            />
          ) : (
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Google linking appears here when Google sign-in is configured.
            </p>
          )}
        </div>
      ) : null}

      {error ? <p className="down" style={{ margin: 0 }}>{error}</p> : null}
      {message ? <p className="up" style={{ margin: 0 }}>{message}</p> : null}
    </div>
  );
}
