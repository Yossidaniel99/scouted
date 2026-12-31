"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FORMATIONS, type FormationId } from "@/lib/lineup";

export function FormationSwitch({ formation }: { formation: FormationId }) {
  const router = useRouter();
  const [busy, setBusy] = useState<FormationId | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: FormationId) {
    if (next === formation || busy) return;
    setBusy(next);
    setError(null);
    try {
      const response = await fetch("/api/formation", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ formation: next }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Could not switch formation");
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {FORMATIONS.map((id) => (
          <button
            key={id}
            type="button"
            className="chip"
            data-active={formation === id}
            disabled={busy != null}
            onClick={() => choose(id)}
          >
            {busy === id ? "Switching..." : id}
          </button>
        ))}
      </div>
      {error && (
        <p className="down" style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
          {error}
        </p>
      )}
    </div>
  );
}
