"use client";

import { useEffect, useState } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const INSTALL_EVENT = "xi-install-prompt";

function readInstallEvent(): InstallPromptEvent | null {
  return (window as unknown as { xiInstallEvent?: InstallPromptEvent | null }).xiInstallEvent ?? null;
}

export function PwaRegister({ placement = "header" }: { placement?: "header" | "profile" }) {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if (placement === "header" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    function onPrompt(event: Event) {
      event.preventDefault();
      const promptEvent = event as InstallPromptEvent;
      (window as unknown as { xiInstallEvent?: InstallPromptEvent | null }).xiInstallEvent = promptEvent;
      window.dispatchEvent(new Event(INSTALL_EVENT));
    }
    function onReady() {
      setInstallEvent(readInstallEvent());
    }
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener(INSTALL_EVENT, onReady);
    onReady();
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener(INSTALL_EVENT, onReady);
    };
  }, [placement]);

  if (!installEvent) return null;
  return (
    <button
      type="button"
      className={placement === "header" ? "chip xi-install xi-install-header" : "lime-btn"}
      aria-label="Install app"
      title="Install app"
      onClick={async () => {
        await installEvent.prompt();
        (window as unknown as { xiInstallEvent?: InstallPromptEvent | null }).xiInstallEvent = null;
        window.dispatchEvent(new Event(INSTALL_EVENT));
        setInstallEvent(null);
      }}
    >
      Install app
    </button>
  );
}
