"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import {
  COIN_EUROS,
  formatPlayMoney,
  formatPlayMoneyPrecise,
  formatShares,
  playMoneyTitle,
  STARTING_CASH,
} from "@/lib/format";
import {
  MIN_ORDER_COINS,
  SHARE_DUST,
  euroAmountFromShares,
  isDustShares,
  maxBuyShares,
  orderTotal,
  roundShares,
  sharesFromEuroAmount,
} from "@/lib/trade-math";
import { celebrate } from "@/components/CelebrationHost";

type SizeMode = "amount" | "shares";

export function TradePanel({
  playerId,
  playerName,
  price,
  signedIn,
  cash,
  sharesOwned,
  active = true,
  priceValued = true,
  maxBuyCoins,
  buyBlockReason = null,
}: {
  playerId: string;
  playerName: string;
  price: number;
  signedIn: boolean;
  cash: number;
  sharesOwned: number;
  active?: boolean;
  priceValued?: boolean;
  maxBuyCoins?: number;
  buyBlockReason?: string | null;
}) {
  const router = useRouter();
  const canBuy = active && priceValued;
  const startLabel = formatPlayMoney(STARTING_CASH);
  const [side, setSide] = useState<"buy" | "sell">(canBuy ? "buy" : "sell");
  const [mode, setMode] = useState<SizeMode>("amount");
  const [amountEuros, setAmountEuros] = useState("100000");
  const [sharesInput, setSharesInput] = useState("0.05");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parsedShares = useMemo(() => {
    if (mode === "shares") {
      const value = Number(sharesInput);
      return Number.isFinite(value) ? roundShares(value) : 0;
    }
    const euros = Number(amountEuros);
    return sharesFromEuroAmount(euros, price, COIN_EUROS);
  }, [mode, sharesInput, amountEuros, price]);

  const parsedEuros = euroAmountFromShares(parsedShares, price, COIN_EUROS);
  const totalCoins = parsedShares > 0 ? orderTotal(price, parsedShares) : 0;
  const spendable = maxBuyCoins == null ? cash : Math.min(cash, Math.max(0, maxBuyCoins));
  const maxBuy = maxBuyShares(spendable, price);
  const overCap =
    side === "buy" &&
    maxBuyCoins != null &&
    totalCoins - Math.max(0, maxBuyCoins) > 1e-9;
  const buyBlocked = Boolean(buyBlockReason) || overCap;
  const capMessage =
    buyBlockReason ??
    (overCap
      ? `This buy would put ${playerName} over 20% of your portfolio. You can add at most ${formatPlayMoneyPrecise(Math.max(0, maxBuyCoins ?? 0))}.`
      : null);
  const sellAll = roundShares(sharesOwned);
  const sellingAll =
    side === "sell" && parsedShares > 0 && parsedShares + SHARE_DUST >= sellAll && sellAll > 0;
  const validShares = parsedShares >= SHARE_DUST;
  const meetsMin = sellingAll || totalCoins >= MIN_ORDER_COINS;
  const canSubmit =
    validShares &&
    meetsMin &&
    (side === "buy"
      ? canBuy && !buyBlocked && parsedShares <= maxBuy + SHARE_DUST
      : parsedShares <= sellAll + SHARE_DUST);

  if (!signedIn) {
    return (
      <div className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
        <strong>Trade {playerName}</strong>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>
          Pick a nickname to get {startLabel} play-money Exchange XI value and trade
          fractional shares against the house at the current price.
        </p>
        <Link href="/#play" className="lime-btn">
          Start with {startLabel}
        </Link>
      </div>
    );
  }

  function applyMax() {
    const nextShares = side === "buy" ? maxBuy : sellAll;
    setSharesInput(String(nextShares));
    setAmountEuros(String(Math.round(euroAmountFromShares(nextShares, price, COIN_EUROS))));
  }

  async function submit() {
    if (!canSubmit || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const shares = sellingAll ? sellAll : parsedShares;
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
          shares,
          idempotencyKey,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? "Trade failed");
        return;
      }
      const filled = Number(data.sharesOwned);
      setMessage(
        `${side === "buy" ? "Bought" : "Sold"} ${formatShares(shares)} share${shares === 1 ? "" : "s"} for ${formatPlayMoneyPrecise(Number(data.total))}`,
      );
      if (Number.isFinite(filled) && isDustShares(filled) && side === "sell") {
        setSharesInput("0");
        setAmountEuros("0");
      }
      if (data.profitableSell) celebrate("Profitable sell");
      if (data.personalBest) celebrate("New personal best");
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
          This player is currently outside the tradeable universe. Buying is
          paused; existing holders can still sell at the current price.
        </div>
      )}
      {capMessage && side === "buy" && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 10,
            background: "rgba(255, 107, 122, 0.1)",
            border: "1px solid rgba(255, 107, 122, 0.3)",
            fontSize: 13,
          }}
        >
          {capMessage}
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
          Sell ({formatShares(sharesOwned)})
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <button
          type="button"
          className="chip"
          data-active={mode === "amount"}
          onClick={() => {
            setMode("amount");
            if (parsedShares > 0) {
              setAmountEuros(String(Math.round(euroAmountFromShares(parsedShares, price, COIN_EUROS))));
            }
          }}
          style={{ justifyContent: "center" }}
        >
          Amount (€)
        </button>
        <button
          type="button"
          className="chip"
          data-active={mode === "shares"}
          onClick={() => {
            setMode("shares");
            if (parsedShares > 0) setSharesInput(String(parsedShares));
          }}
          style={{ justifyContent: "center" }}
        >
          Shares
        </button>
      </div>

      <div style={{ display: "grid", gap: 6 }}>
        <label htmlFor="trade-size" className="muted" style={{ fontSize: 13 }}>
          {mode === "amount" ? "Euro amount" : "Share quantity"}
        </label>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            id="trade-size"
            className="input"
            type="number"
            min={mode === "amount" ? 1000 : 0.000001}
            step={mode === "amount" ? 1000 : 0.0001}
            value={mode === "amount" ? amountEuros : sharesInput}
            onChange={(event) => {
              const next = event.target.value;
              if (mode === "amount") {
                setAmountEuros(next);
                const euros = Number(next);
                if (Number.isFinite(euros) && price > 0) {
                  setSharesInput(String(sharesFromEuroAmount(euros, price, COIN_EUROS)));
                }
              } else {
                setSharesInput(next);
                const qty = Number(next);
                if (Number.isFinite(qty) && price > 0) {
                  setAmountEuros(String(Math.round(euroAmountFromShares(qty, price, COIN_EUROS))));
                }
              }
            }}
          />
          <button type="button" className="chip" onClick={applyMax}>
            {side === "sell" ? "Sell all" : "Max"}
          </button>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          {mode === "amount"
            ? `≈ ${formatShares(parsedShares)} share${parsedShares === 1 ? "" : "s"}`
            : `≈ ${formatPlayMoneyPrecise(totalCoins)}`}
          {" · "}min {formatPlayMoney(MIN_ORDER_COINS)}
        </div>
      </div>

      <div className="muted" style={{ display: "grid", gap: 4, fontSize: 13 }}>
        <span title={playMoneyTitle(cash)}>Cash {formatPlayMoneyPrecise(cash)}</span>
        {maxBuyCoins != null && (
          <span>20% cap room {formatPlayMoneyPrecise(Math.max(0, maxBuyCoins))}</span>
        )}
        <span title={playMoneyTitle(price)}>Price {formatPlayMoneyPrecise(price)}</span>
        <span title={playMoneyTitle(totalCoins)}>
          Total {formatPlayMoneyPrecise(totalCoins)} · {formatShares(parsedShares)} share
          {parsedShares === 1 ? "" : "s"}
        </span>
        {mode === "shares" && parsedEuros > 0 ? (
          <span>Euro amount {formatPlayMoneyPrecise(totalCoins)}</span>
        ) : null}
      </div>

      <button
        type="button"
        className="lime-btn"
        disabled={busy || !canSubmit || (side === "buy" && !canBuy)}
        onClick={submit}
      >
        {busy
          ? "Executing..."
          : `${side === "buy" ? "Buy" : "Sell"} ${validShares ? formatShares(sellingAll ? sellAll : parsedShares) : 0} share${parsedShares === 1 ? "" : "s"}`}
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
