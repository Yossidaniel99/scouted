"use client";

import { useEffect, useState } from "react";

function formatRemain(ms: number): string {
  if (ms <= 0) return "0:00";
  const total = Math.floor(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function CallsCountdown({
  targetIso,
  label,
  compact = false,
}: {
  targetIso: string;
  label: string;
  compact?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remain = Date.parse(targetIso) - now;
  if (compact) {
    return (
      <strong style={{ letterSpacing: "-0.03em", color: "var(--lime)", fontSize: 13 }}>
        {formatRemain(remain)}
      </strong>
    );
  }
  return (
    <div className="card" style={{ padding: "12px 14px", display: "flex", justifyContent: "space-between", gap: 12 }}>
      <span className="muted" style={{ fontSize: 13 }}>
        {label}
      </span>
      <strong style={{ letterSpacing: "-0.03em", color: "var(--lime)" }}>{formatRemain(remain)}</strong>
    </div>
  );
}
