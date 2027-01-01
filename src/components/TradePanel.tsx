"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  COIN_EUROS,
  formatPlayMoney,
  formatPlayMoneyPrecise,
  formatShareQuantity,
  formatShares,
  playMoneyTitle,
  STARTING_CASH,
} from "@/lib/format";
import {
  MIN_ORDER_COINS,
  SHARE_DUST,
  euroAmountFromShares,
  maxBuyShares,
  orderTotal,
  roundShares,
  sharesFromEuroAmount,
} from "@/lib/trade-math";
import { celebrate, toast } from "@/components/CelebrationHost";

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
  const [amountEuros, setAmountEuros] = useState("500000");
  const [sharesInput, setSharesInput] = useState("0.05");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sellPrompt, setSellPrompt] = useState<string | null>(null);
  const [liveCash, setLiveCash] = useState(cash);
  const [liveShares, setLiveShares] = useState(sharesOwned);

  useEffect(() => {
    setLiveCash(cash);
    setLiveShares(sharesOwned);
  }, [cash, sharesOwned]);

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
  const spendable = maxBuyCoins == null ? liveCash : Math.min(liveCash, Math.max(0, maxBuyCoins));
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
  const sellAll = roundShares(liveShares);
  const sellingAll =
    side === "sell" && parsedShares > 0 && parsedShares + SHARE_DUST >= sellAll && sellAll > 0;
  const validShares = parsedShares >= SHARE_DUST;
  const meetsMin = sellingAll || totalCoins >= MIN_ORDER_COINS;
  const sellExceeds = side === "sell" && parsedShares > sellAll + SHARE_DUST;
  const canSubmit =
    validShares &&
    meetsMin &&
    (side === "buy"
      ? canBuy && !buyBlocked && parsedShares <= maxBuy + SHARE_DUST
      : parsedShares <= sellAll + SHARE_DUST);

  if (!signedIn) {
    return (
      <div id="trade-panel" className="card" style={{ padding: 16, display: "grid", gap: 10 }}>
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
    if (sellExceeds) {
      setSellPrompt(`You own ${formatShares(sellAll)} ${sellAll === 1 ? "share" : "shares"} – sell all?`);
      return;
    }
    if (!canSubmit || busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    setSellPrompt(null);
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
      if (Number.isFinite(Number(data.cash))) setLiveCash(Number(data.cash));
      if (Number.isFinite(filled)) setLiveShares(filled);
      setMessage(
        `${side === "buy" ? "Bought" : "Sold"} ${formatShareQuantity(shares)} for ${formatPlayMoneyPrecise(Number(data.total))}`,
      );
      setAmountEuros("");
      setSharesInput("");
      if (data.firstTrade) celebrate("First trade");
      else if (data.profitableSell) celebrate("Profitable sell");
      else if (data.personalBest) celebrate("New personal best");
      if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
        toast(
          data.newlyUnlocked.length === 1
            ? `Trophy unlocked: ${data.newlyUnlocked[0].title}`
            : `${data.newlyUnlocked.length} trophies unlocked`,
        );
      }
      router.refresh();
      window.dispatchEvent(new Event("xi-session-refresh"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="trade-panel" className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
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
          Sell ({formatShares(liveShares)})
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
            ? `≈ ${formatShareQuantity(parsedShares)}`
            : `≈ ${formatPlayMoneyPrecise(totalCoins)}`}
          {" · "}min {formatPlayMoney(MIN_ORDER_COINS)}
        </div>
      </div>

      <div className="muted" style={{ display: "grid", gap: 4, fontSize: 13 }}>
        <span title={playMoneyTitle(liveCash)}>Cash {formatPlayMoneyPrecise(liveCash)}</span>
        {maxBuyCoins != null && (
          <span>20% cap room {formatPlayMoneyPrecise(Math.max(0, maxBuyCoins))}</span>
        )}
        <span title={playMoneyTitle(price)}>Price {formatPlayMoneyPrecise(price)}</span>
        <span title={playMoneyTitle(totalCoins)}>
          Total {formatPlayMoneyPrecise(totalCoins)} · {formatShareQuantity(parsedShares)}
        </span>
        {mode === "shares" && parsedEuros > 0 ? (
          <span>Euro amount {formatPlayMoneyPrecise(totalCoins)}</span>
        ) : null}
      </div>

      <button
        type="button"
        className="lime-btn"
        disabled={busy || (!canSubmit && !sellExceeds) || (side === "buy" && !canBuy)}
        onClick={submit}
      >
        {busy
          ? "Executing..."
          : `${side === "buy" ? "Buy" : "Sell"} ${validShares ? formatShareQuantity(sellingAll ? sellAll : parsedShares) : "0 shares"}`}
      </button>

      {sellPrompt && (
        <div className="card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <p style={{ margin: 0, fontSize: 13 }}>{sellPrompt}</p>
          <button
            type="button"
            className="lime-btn"
            onClick={() => {
              setSharesInput(String(sellAll));
              setAmountEuros(String(Math.round(euroAmountFromShares(sellAll, price, COIN_EUROS))));
              setSellPrompt(null);
            }}
          >
            Sell all
          </button>
        </div>
      )}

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
