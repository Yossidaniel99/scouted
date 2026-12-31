/** Play-money trade sizing. 1 coin = €1M; cash and shares keep 6 decimal places. */

export const CASH_DECIMALS = 6;
export const SHARE_DECIMALS = 6;
export const SHARE_SCALE = 1_000_000;
export const SHARE_DUST = 1 / SHARE_SCALE;
/** €1,000 minimum order, in coins. */
export const MIN_ORDER_COINS = 0.001;

export function roundCash(value: number): number {
  return Math.round(value * SHARE_SCALE) / SHARE_SCALE;
}

export function roundShares(value: number): number {
  return Math.round(value * SHARE_SCALE) / SHARE_SCALE;
}

export function isDustShares(shares: number): boolean {
  return !Number.isFinite(shares) || shares < SHARE_DUST;
}

export function orderTotal(price: number, shares: number): number {
  return roundCash(price * shares);
}

export function maxBuyShares(cash: number, price: number): number {
  if (!(price > 0) || !(cash > 0)) return 0;
  let shares = roundShares(Math.floor((cash / price) * SHARE_SCALE + 1e-9) / SHARE_SCALE);
  while (shares >= SHARE_DUST && orderTotal(price, shares) > cash + 1e-12) {
    shares = roundShares(shares - SHARE_DUST);
  }
  return isDustShares(shares) ? 0 : shares;
}

export function sharesFromEuroAmount(euros: number, priceCoins: number, coinEuros: number): number {
  if (!(priceCoins > 0) || !(coinEuros > 0) || !Number.isFinite(euros)) return 0;
  return roundShares(euros / coinEuros / priceCoins);
}

export function euroAmountFromShares(shares: number, priceCoins: number, coinEuros: number): number {
  if (!Number.isFinite(shares) || !Number.isFinite(priceCoins)) return 0;
  return shares * priceCoins * coinEuros;
}
