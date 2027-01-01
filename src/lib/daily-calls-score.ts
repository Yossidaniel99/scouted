/** Base points for a correct rise call before the rarity multiplier. */
export const CALL_BASE_POINTS = 100;
/** Cap so a unique hit among a large field stays readable on the board. */
export const CALL_MAX_RARITY = 10;

export function rarityMultiplier(pickCount: number, humanCallers: number): number {
  if (!(humanCallers > 0) || !(pickCount > 0)) return 1;
  const share = pickCount / humanCallers;
  if (!(share > 0) || !Number.isFinite(share)) return 1;
  const raw = 1 / share;
  return Math.min(CALL_MAX_RARITY, Math.round(raw * 100) / 100);
}

export function pickPoints(correct: boolean, multiplier: number): number {
  if (!correct) return 0;
  const safe = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1;
  return Math.round(CALL_BASE_POINTS * safe);
}

export function callScore(pickPointValues: number[]): number {
  return pickPointValues.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

export function isCorrectRise(changePct: number | null | undefined): boolean {
  return typeof changePct === "number" && Number.isFinite(changePct) && changePct > 0;
}
