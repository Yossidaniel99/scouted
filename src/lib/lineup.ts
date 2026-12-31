import type { PositionGroup } from "./club-meta";
import { formatPlayMoneyPrecise } from "./format";
import { MIN_ORDER_COINS, roundCash } from "./trade-math";

export const FORMATIONS = ["4-3-3", "4-4-2", "3-5-2"] as const;
export type FormationId = (typeof FORMATIONS)[number];
export const DEFAULT_FORMATION: FormationId = "4-3-3";

export const BENCH_SLOTS = 4;
export const MAX_DISTINCT_PLAYERS = 15;
export const MAX_PLAYER_WEIGHT = 0.2;
export const STARTING_XI_SIZE = 11;

export type FormationSlots = Record<PositionGroup, number>;

export const FORMATION_SLOTS: Record<FormationId, FormationSlots> = {
  "4-3-3": { GK: 1, DF: 4, MF: 3, FW: 3 },
  "4-4-2": { GK: 1, DF: 4, MF: 4, FW: 2 },
  "3-5-2": { GK: 1, DF: 3, MF: 5, FW: 2 },
};

export type LineupHolding = {
  playerId: string;
  positionGroup: PositionGroup;
  value: number;
};

export type AssignedSlot<T extends LineupHolding> = {
  slotId: string;
  role: "starter" | "bench";
  positionGroup: PositionGroup | "BENCH";
  index: number;
  holding: T | null;
};

export type AssignedLineup<T extends LineupHolding> = {
  formation: FormationId;
  starters: AssignedSlot<T>[];
  bench: AssignedSlot<T>[];
  overflow: T[];
};

export function isFormationId(value: string | null | undefined): value is FormationId {
  return FORMATIONS.includes(value as FormationId);
}

export function parseFormation(value: string | null | undefined): FormationId {
  return isFormationId(value) ? value : DEFAULT_FORMATION;
}

export function slotLabel(group: PositionGroup | "BENCH"): string {
  if (group === "DF") return "DEF";
  if (group === "MF") return "MID";
  if (group === "FW") return "FWD";
  if (group === "BENCH") return "BENCH";
  return "GK";
}

export function marketPosParam(group: PositionGroup | "BENCH"): string | null {
  if (group === "BENCH") return null;
  return group;
}

function sortHoldings<T extends LineupHolding>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) => b.value - a.value || a.playerId.localeCompare(b.playerId),
  );
}

export function assignLineup<T extends LineupHolding>(
  holdings: T[],
  formation: FormationId,
): AssignedLineup<T> {
  const slots = FORMATION_SLOTS[formation];
  const byGroup: Record<PositionGroup, T[]> = { GK: [], DF: [], MF: [], FW: [] };
  for (const holding of holdings) {
    const group = byGroup[holding.positionGroup] ? holding.positionGroup : "MF";
    byGroup[group].push(holding);
  }

  const starters: AssignedSlot<T>[] = [];
  const leftovers: T[] = [];
  (["FW", "MF", "DF", "GK"] as PositionGroup[]).forEach((group) => {
    const ranked = sortHoldings(byGroup[group]);
    const count = slots[group];
    for (let index = 0; index < count; index += 1) {
      starters.push({
        slotId: `${group}-${index}`,
        role: "starter",
        positionGroup: group,
        index,
        holding: ranked[index] ?? null,
      });
    }
    leftovers.push(...ranked.slice(count));
  });

  const benchPlayers = sortHoldings(leftovers);
  const bench: AssignedSlot<T>[] = [];
  for (let index = 0; index < BENCH_SLOTS; index += 1) {
    bench.push({
      slotId: `BENCH-${index}`,
      role: "bench",
      positionGroup: "BENCH",
      index,
      holding: benchPlayers[index] ?? null,
    });
  }

  return {
    formation,
    starters,
    bench,
    overflow: benchPlayers.slice(BENCH_SLOTS),
  };
}

export function lineupFits(holdings: LineupHolding[], formation: FormationId): boolean {
  if (holdings.length > MAX_DISTINCT_PLAYERS) return false;
  return assignLineup(holdings, formation).overflow.length === 0;
}

export function openSlotFor(
  holdings: LineupHolding[],
  formation: FormationId,
  positionGroup: PositionGroup,
): "starter" | "bench" | null {
  if (holdings.length >= MAX_DISTINCT_PLAYERS) return null;
  const assigned = assignLineup(holdings, formation);
  if (assigned.overflow.length > 0) return null;
  const startersOpen = assigned.starters.some(
    (slot) => slot.positionGroup === positionGroup && slot.holding == null,
  );
  if (startersOpen) return "starter";
  const benchOpen = assigned.bench.some((slot) => slot.holding == null);
  if (benchOpen) return "bench";
  return null;
}

export function canAddPlayer(
  holdings: LineupHolding[],
  formation: FormationId,
  playerId: string,
  positionGroup: PositionGroup,
): { ok: true } | { ok: false; reason: string } {
  if (holdings.some((row) => row.playerId === playerId)) return { ok: true };
  if (holdings.length >= MAX_DISTINCT_PLAYERS) {
    return {
      ok: false,
      reason: "Your squad already has 15 football players. Sell one to scout another.",
    };
  }
  const slot = openSlotFor(holdings, formation, positionGroup);
  if (!slot) {
    return {
      ok: false,
      reason: `No open ${slotLabel(positionGroup)} slot or bench place for this football player. Sell someone or switch formation.`,
    };
  }
  return { ok: true };
}

export function capRoomCoins(totalValue: number, currentPlayerValue: number): number {
  const cap = roundCash(MAX_PLAYER_WEIGHT * Math.max(0, totalValue));
  return roundCash(Math.max(0, cap - Math.max(0, currentPlayerValue)));
}

export function maxBuyCoinsUnderCap(input: {
  cash: number;
  totalValue: number;
  currentPlayerValue: number;
}): number {
  return roundCash(Math.min(Math.max(0, input.cash), capRoomCoins(input.totalValue, input.currentPlayerValue)));
}

export function buyExceedsCap(input: {
  totalValue: number;
  currentPlayerValue: number;
  buyTotal: number;
}): boolean {
  const nextValue = roundCash(input.currentPlayerValue + input.buyTotal);
  const cap = roundCash(MAX_PLAYER_WEIGHT * Math.max(0, input.totalValue));
  return nextValue - cap > 1e-9;
}

export function capBlockMessage(playerName: string, maxCoins: number): string {
  if (maxCoins < MIN_ORDER_COINS) {
    return `${playerName} is already at the 20% portfolio cap. You can add at most ${formatPlayMoneyPrecise(Math.max(0, maxCoins))}.`;
  }
  return `This buy would put ${playerName} over 20% of your portfolio. You can add at most ${formatPlayMoneyPrecise(maxCoins)}.`;
}

export function formationBlockMessage(formation: FormationId): string {
  return `This squad does not fit a ${formation}. Sell a football player or free a bench place first.`;
}
