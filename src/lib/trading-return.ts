import { round2, round6, STARTING_CASH } from "./format";

/** Trading P&L excludes bonus cash so daily scout credits are not performance. */
export function tradingReturn(input: {
  cash: number;
  holdingsValue: number;
  bonusNet: number;
}): {
  totalValue: number;
  bonusNet: number;
  competitionValue: number;
  pnl: number;
  pnlPct: number;
} {
  const totalValue = round6(input.cash + input.holdingsValue);
  const bonusNet = round6(input.bonusNet);
  const competitionValue = round6(totalValue - bonusNet);
  const pnl = round6(competitionValue - STARTING_CASH);
  const pnlPct = STARTING_CASH > 0 ? round2((pnl / STARTING_CASH) * 100) : 0;
  return { totalValue, bonusNet, competitionValue, pnl, pnlPct };
}
