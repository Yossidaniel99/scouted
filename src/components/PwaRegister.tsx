"use client";

import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function PwaRegister() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    function onPrompt(event: Event) {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    }
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (!installEvent) return null;
  return (
    <button
      type="button"
      className="chip xi-install"
      aria-label="Install app"
      title="Install app"
      onClick={async () => {
        await installEvent.prompt();
        setInstallEvent(null);
      }}
    >
      <span className="xi-install-icon" aria-hidden>
        ↓
      </span>
      <span className="xi-install-label">Install app</span>
    </button>
  );
}
