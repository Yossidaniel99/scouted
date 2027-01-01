export const STARTING_CASH = 10;
/** Internal ledger unit. Displayed play money uses 1 coin = €1M Exchange XI value. */
export const COIN_EUROS = 1_000_000;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Share quantity for lists and tickets. Up to 4 decimals, or 6 when a 4-decimal view would hide dust. */
export function formatShares(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const digits = abs > 0 && abs < 0.0001 ? 6 : 4;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
}

export function shareWord(value: number): "share" | "shares" {
  return Math.abs(value) === 1 ? "share" : "shares";
}

export function formatShareQuantity(value: number): string {
  return `${formatShares(value)} ${shareWord(value)}`;
}

export function formatCoins(value: number, digits = 2): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatSignificant(value: number, sig = 3): string {
  if (!Number.isFinite(value) || value === 0) return "0";
  const exp = Math.floor(Math.log10(Math.abs(value)));
  const decimals = Math.max(0, sig - 1 - exp);
  const rounded = Number(value.toFixed(decimals));
  return String(rounded);
}

/**
 * Human play-money display. 171.17 coins → €171M, 0.0085 → €8.5K, 10 → €10M.
 * Rounded to 3 significant figures. Not a real transfer fee.
 */
export function formatPlayMoney(coins: number): string {
  if (!Number.isFinite(coins)) return "—";
  const sign = coins < 0 ? "-" : "";
  const euros = Math.abs(coins) * COIN_EUROS;
  if (euros === 0) return "€0";

  const units = [
    { div: 1_000_000_000, suffix: "B" },
    { div: 1_000_000, suffix: "M" },
    { div: 1_000, suffix: "K" },
  ] as const;

  for (let i = 0; i < units.length; i += 1) {
    const unit = units[i]!;
    if (euros < unit.div && i < units.length - 1) continue;
    if (euros < unit.div) break;
    let scaled = euros / unit.div;
    let suffix: string = unit.suffix;
    const rounded = Number(formatSignificant(scaled, 3));
    if (rounded >= 1000 && i > 0) {
      scaled = euros / units[i - 1]!.div;
      suffix = units[i - 1]!.suffix;
    }
    return `${sign}€${formatSignificant(scaled, 3)}${suffix}`;
  }

  return `${sign}€${formatSignificant(euros, 3)}`;
}

export function formatPlayMoneyPrecise(coins: number): string {
  if (!Number.isFinite(coins)) return "—";
  const euros = coins * COIN_EUROS;
  return `€${euros.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export function playMoneyTitle(coins: number): string {
  return `${formatCoins(coins)} coins · ${formatPlayMoneyPrecise(coins)} play-money Exchange XI value`;
}

export function formatPct(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}
