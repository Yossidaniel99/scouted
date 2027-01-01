import { seasonReturnPct } from "./season-calendar";

export type DuelSideSnapshot = {
  startValue: number;
  startBonusNet: number;
  liveValue: number;
  liveBonusNet: number;
};

export function duelReturnPct(side: DuelSideSnapshot): number {
  return seasonReturnPct(side);
}

export function duelWinner(
  creatorUserId: number,
  opponentUserId: number,
  creatorReturnPct: number,
  opponentReturnPct: number,
): number | null {
  if (creatorReturnPct > opponentReturnPct) return creatorUserId;
  if (opponentReturnPct > creatorReturnPct) return opponentUserId;
  return null;
}
