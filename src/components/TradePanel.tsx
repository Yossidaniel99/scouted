"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatPlayMoneyPrecise, playMoneyTitle } from "@/lib/format";

export function TradePanel({
  playerId,
  playerName,
  price,
  signedIn,
  cash,
  sharesOwned,
  active = true,
  priceValued = true,
}: {
  playerId: string;
  playerName: string;
  price: number;
  signedIn: boolean;
  cash: number;
  sharesOwned: number;
  active?: boolean;
  priceValued?: boolean;
}) {
  const router = useRouter();
  const canBuy = active && priceValued;
  const [side, setSide] = useState<"buy" | "sell">(canBuy ? "buy" : "sell");
  const [shares, setShares] = useState("1");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!signedIn) {
    return (
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Trade {playerName}</strong>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>
          Pick a nickname to get €10B play-money Exchange XI value and trade against the house
          at the current price.
        </p>
        <Link href="/#play" className="lime-btn">
          Start with €10B
        </Link>
      </div>
    );
  }

  const parsedShares = Number.parseInt(shares, 10);
  const validShares = Number.isInteger(parsedShares) && parsedShares > 0;
  const total = validShares ? parsedShares * price : 0;

  async function submit() {
    if (!validShares || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      const response = await fetch("/api/trade", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({
          playerId,
          side,
          shares: parsedShares,
          idempotencyKey,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Trade failed");
        return;
      }
      setMessage(
        `${side === "buy" ? "Bought" : "Sold"} ${parsedShares} share${parsedShares === 1 ? "" : "s"} for ${formatPlayMoneyPrecise(Number(data.total))}`,
      );
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      {!active && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 10,
            background: "rgba(255, 196, 61, 0.1)",
            border: "1px solid rgba(255, 196, 61, 0.3)",
            fontSize: 13,
          }}
        >
          This player is currently outside Europe&apos;s top leagues + MLS. Buying is
          paused; existing holders can still sell at the current price.
        </div>
      )}
      {active && !priceValued && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 10,
            background: "rgba(255, 196, 61, 0.1)",
            border: "1px solid rgba(255, 196, 61, 0.3)",
            fontSize: 13,
          }}
        >
          Valuation coming soon — buying is paused until this player is model-valued.
          Existing holders can still sell.
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          type="button"
          className="chip"
          data-active={side === "buy"}
          disabled={!canBuy}
          onClick={() => setSide("buy")}
          style={{ justifyContent: "center", opacity: canBuy ? 1 : 0.45 }}
        >
          Buy
        </button>
        <button
          type="button"
          className="chip"
          data-active={side === "sell"}
          onClick={() => setSide("sell")}
          style={{ justifyContent: "center" }}
        >
          Sell ({sharesOwned})
        </button>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <label htmlFor="shares" className="muted" style={{ fontSize: 13 }}>
          Shares
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            id="shares"
            className="input"
            type="number"
            min={1}
            max={10000}
            step={1}
            value={shares}
            onChange={(event) => setShares(event.target.value)}
          />
          {[1, 5, 10].map((preset) => (
            <button
              key={preset}
              type="button"
              className="chip"
              onClick={() => setShares(String(preset))}
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      <div className="muted" style={{ display: "grid", gap: 4, fontSize: 13 }}>
        <span title={playMoneyTitle(cash)}>Cash {formatPlayMoneyPrecise(cash)}</span>
        <span title={playMoneyTitle(price)}>Price {formatPlayMoneyPrecise(price)}</span>
        <span title={playMoneyTitle(total)}>Total {formatPlayMoneyPrecise(total)}</span>
      </div>

      <button
        type="button"
        className="lime-btn"
        disabled={busy || !validShares || (side === "buy" && !canBuy)}
        onClick={submit}
      >
        {busy
          ? "Executing..."
          : `${side === "buy" ? "Buy" : "Sell"} ${validShares ? parsedShares : 0} share${parsedShares === 1 ? "" : "s"}`}
      </button>

      {message && (
        <p className="up" style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
          {message}
        </p>
      )}
      {error && (
        <p className="down" style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
          {error}
        </p>
      )}
    </div>
  );
}
