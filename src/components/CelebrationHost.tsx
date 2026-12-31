"use client";

import { useEffect, useState } from "react";

type Burst = { id: number; label: string };

export function celebrate(label: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("xi-celebrate", { detail: label }));
}

export function CelebrationHost() {
  const [burst, setBurst] = useState<Burst | null>(null);

  useEffect(() => {
    function onCelebrate(event: Event) {
      const label = (event as CustomEvent<string>).detail || "Nice!";
      setBurst({ id: Date.now(), label });
    }
    window.addEventListener("xi-celebrate", onCelebrate);
    return () => window.removeEventListener("xi-celebrate", onCelebrate);
  }, []);

  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(null), 2200);
    return () => window.clearTimeout(timer);
  }, [burst]);

  if (!burst) return null;
  return (
    <div className="xi-confetti" aria-live="polite">
      {Array.from({ length: 28 }, (_, index) => (
        <span key={`${burst.id}-${index}`} style={{ left: `${(index * 17) % 100}%`, animationDelay: `${(index % 7) * 0.05}s` }} />
      ))}
      <strong>{burst.label}</strong>
    </div>
  );
}
