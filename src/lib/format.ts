export const STARTING_CASH = 10000;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatCoins(value: number, digits = 2): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPct(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}
