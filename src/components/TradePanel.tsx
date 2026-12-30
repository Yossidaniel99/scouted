"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { formatCoins } from "@/lib/format";

export function TradePanel({
  playerId,
  price,
  cash,
  owned,
  signedIn,
}: {
  playerId: string;
  price: number;
  cash: number;
  owned: number;
  signedIn: boolean;
}) {
  const router = useRouter();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [shares, setShares] = useState(1);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const total = useMemo(() => Math.round(price * shares * 100) / 100, [price, shares]);
  const maxBuy = Math.max(0, Math.floor(cash / price));

  async function submit() {
    setPending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/trade", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerId, side, shares }),
      });
      const data = (await response.json()) as {
        error?: string;
        sharesOwned?: number;
        total?: number;
      };
      if (!response.ok) {
        setError(data.error ?? "Trade failed");
        return;
      }
      setNotice(
        side === "buy"
          ? `Bought ${shares} ${shares === 1 ? "share" : "shares"} for ${formatCoins(data.total ?? total)} coins.`
          : `Sold ${shares} ${shares === 1 ? "share" : "shares"} for ${formatCoins(data.total ?? total)} coins.`,
      );
      setSide("buy");
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  if (!signedIn) {
    return (
      <div className="card" style={{ padding: 16 }}>
        <p style={{ marginTop: 0 }}>Join with a nickname to buy or sell.</p>
        <Link className="lime-btn" href="/#play" style={{ width: "100%" }}>
          Play with 10,000 coins
        </Link>
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => setSide("buy")}
          style={{
            background: side === "buy" ? "var(--lime)" : "transparent",
            color: side === "buy" ? "var(--lime-ink)" : "var(--text)",
            fontWeight: 700,
          }}
        >
          Buy
        </button>
        <button
          type="button"
          className="ghost-btn"
          onClick={() => setSide("sell")}
          style={{
            background: side === "sell" ? "#ff6b7a" : "transparent",
            color: side === "sell" ? "#2a0b10" : "var(--text)",
            fontWeight: 700,
          }}
        >
          Sell
        </button>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span className="muted">Shares</span>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setShares((value) => Math.max(1, value - 1))}
          >
            −
          </button>
          <input
            className="field"
            style={{ width: 88, textAlign: "center" }}
            inputMode="numeric"
            value={shares}
            onChange={(event) => {
              const next = Number(event.target.value);
              if (Number.isInteger(next) && next >= 1) setShares(Math.min(next, 5000));
            }}
          />
          <button
            type="button"
            className="ghost-btn"
            onClick={() => setShares((value) => Math.min(5000, value + 1))}
          >
            +
          </button>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <span className="muted">Total</span>
        <strong>{formatCoins(total)} coins</strong>
      </div>
      <div className="muted" style={{ fontSize: 13 }}>
        Cash {formatCoins(cash)} · Owned {owned}
        {side === "buy" ? ` · Max ${maxBuy}` : ""}
      </div>
      <button
        type="button"
        className="lime-btn"
        disabled={pending || (side === "buy" ? shares > maxBuy : shares > owned)}
        onClick={submit}
        style={
          side === "sell"
            ? { background: "#ff6b7a", color: "#2a0b10" }
            : undefined
        }
      >
        {pending ? "Working…" : side === "buy" ? "Buy shares" : "Sell shares"}
      </button>
      {error ? (
        <p className="down" style={{ margin: 0, fontSize: 13 }}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="up" style={{ margin: 0, fontSize: 13 }}>
          {notice}
        </p>
      ) : null}
    </div>
  );
}
