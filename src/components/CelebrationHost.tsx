"use client";

import { useEffect, useState } from "react";

type Burst = { id: number; label: string; toast?: boolean };

export function celebrate(label: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("xi-celebrate", { detail: label }));
}

export function toast(label: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("xi-toast", { detail: label }));
}

export function CelebrationHost() {
  const [burst, setBurst] = useState<Burst | null>(null);
  const [notice, setNotice] = useState<Burst | null>(null);

  useEffect(() => {
    function onCelebrate(event: Event) {
      const label = (event as CustomEvent<string>).detail || "Nice!";
      setBurst({ id: Date.now(), label });
    }
    function onToast(event: Event) {
      const label = (event as CustomEvent<string>).detail || "Nice!";
      setNotice({ id: Date.now(), label, toast: true });
    }
    window.addEventListener("xi-celebrate", onCelebrate);
    window.addEventListener("xi-toast", onToast);
    return () => {
      window.removeEventListener("xi-celebrate", onCelebrate);
      window.removeEventListener("xi-toast", onToast);
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(null), 2200);
    return () => window.clearTimeout(timer);
  }, [burst]);

  return (
    <>
      {notice ? (
        <div className="xi-toast" aria-live="polite">
          {notice.label}
        </div>
      ) : null}
      {burst ? (
    <div className="xi-confetti" aria-live="polite">
      {Array.from({ length: 28 }, (_, index) => (
        <span key={`${burst.id}-${index}`} style={{ left: `${(index * 17) % 100}%`, animationDelay: `${(index % 7) * 0.05}s` }} />
      ))}
      <strong>{burst.label}</strong>
    </div>
      ) : null}
    </>
  );
}
