"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function ProfileEditor({
  displayName,
  avatarUrl,
  isGuest,
  children,
}: {
  displayName: string;
  avatarUrl: string;
  isGuest: boolean;
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [name, setName] = useState(displayName);
  const [preview, setPreview] = useState(avatarUrl);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function saveName(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: name }),
      });
      const data = (await response.json()) as { error?: string; displayName?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not save name");
        return;
      }
      setMessage("Name saved");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function savePhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const form = new FormData();
      form.set("photo", file);
      const response = await fetch("/api/profile", { method: "POST", body: form });
      const data = (await response.json()) as { error?: string; avatarUrl?: string };
      if (!response.ok) {
        setError(data.error ?? "Could not upload photo");
        return;
      }
      if (data.avatarUrl) setPreview(data.avatarUrl);
      setMessage("Photo saved");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  }

  async function removeAccount() {
    const typed = window.prompt(
      "Delete this account and its play-money portfolio? Type DELETE to confirm.",
    );
    if (typed !== "DELETE") return;
    const response = await fetch("/api/account/delete", { method: "POST" });
    if (!response.ok) {
      setError("Could not delete the account");
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {isGuest ? (
        <div className="card" style={{ padding: 16 }}>
          <strong>Save this guest portfolio</strong>
          <p className="muted" style={{ margin: "8px 0 12px", lineHeight: 1.45 }}>
            Sign in with Google or a username and password on this
            device to keep your play-money cash, shares, and trade history.
          </p>
          <a href="/signin" className="lime-btn">
            Sign in to save progress
          </a>
        </div>
      ) : null}

      <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={preview}
            alt=""
            width={72}
            height={72}
            style={{ width: 72, height: 72, borderRadius: "50%", objectFit: "cover" }}
          />
          <label className="ghost-btn" style={{ cursor: "pointer" }}>
            Upload photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={savePhoto}
              hidden
            />
          </label>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>
          JPEG, PNG, or WebP up to 2 MB. We store a 256px copy and strip photo
          metadata.
        </p>
      </div>

      <form onSubmit={saveName} className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <label htmlFor="displayName" className="muted" style={{ fontSize: 13 }}>
          Display name
        </label>
        <input
          id="displayName"
          className="field"
          value={name}
          maxLength={24}
          onChange={(event) => setName(event.target.value)}
        />
        <button className="lime-btn" type="submit" disabled={pending}>
          Save name
        </button>
      </form>

      {error ? <p className="down">{error}</p> : null}
      {message ? <p className="up">{message}</p> : null}

      {children}

      <button type="button" className="ghost-btn" onClick={logout}>
        Sign out
      </button>
      <button type="button" className="danger-btn" onClick={removeAccount}>
        Delete account
      </button>
    </div>
  );
}
