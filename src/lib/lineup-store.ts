import { asNumber, sql } from "./db";
import {
  canAddPlayer,
  capBlockMessage,
  capRoomCoins,
  DEFAULT_FORMATION,
  formationBlockMessage,
  lineupFits,
  maxBuyCoinsUnderCap,
  parseFormation,
  type FormationId,
  type LineupHolding,
} from "./lineup";
import type { PositionGroup } from "./club-meta";
import { maxBuyShares, MIN_ORDER_COINS, roundCash } from "./trade-math";

export type SquadHolding = LineupHolding & {
  price: number;
  shares: number;
};

export async function readUserFormation(userId: number): Promise<FormationId> {
  const rows = await sql<{ formation: string | null }>(
    "select formation from users where id = $1 limit 1",
    [userId],
  );
  return parseFormation(rows[0]?.formation ?? DEFAULT_FORMATION);
}

export async function loadSquadHoldings(userId: number): Promise<SquadHolding[]> {
  const rows = await sql<{
    player_id: string;
    shares: string | number;
    current_price: string | number;
    position_group: PositionGroup;
  }>(
    `select h.player_id, h.shares, p.current_price, p.position_group
     from holdings h
     join players p on p.id = h.player_id
     where h.user_id = $1`,
    [userId],
  );
  return rows.map((row) => {
    const shares = asNumber(row.shares);
    const price = asNumber(row.current_price);
    return {
      playerId: row.player_id,
      shares,
      price,
      positionGroup: row.position_group,
      value: roundCash(shares * price),
    };
  });
}

export async function setUserFormation(
  userId: number,
  formation: FormationId,
): Promise<FormationId> {
  const holdings = await loadSquadHoldings(userId);
  if (!lineupFits(holdings, formation)) {
    throw new Error(formationBlockMessage(formation));
  }
  await sql("update users set formation = $2 where id = $1", [userId, formation]);
  return formation;
}

export type BuyLimitView = {
  formation: FormationId;
  alreadyHeld: boolean;
  canBuyNewSlot: boolean;
  slotReason: string | null;
  maxCoins: number;
  maxShares: number;
  cash: number;
  totalValue: number;
  currentPlayerValue: number;
};

export async function getBuyLimits(
  userId: number,
  playerId: string,
  price: number,
  positionGroup: PositionGroup,
  shortName: string,
): Promise<BuyLimitView> {
  const users = await sql<{ cash: string | number; formation: string | null }>(
    "select cash, formation from users where id = $1 limit 1",
    [userId],
  );
  const cash = asNumber(users[0]?.cash ?? 0);
  const formation = parseFormation(users[0]?.formation);
  const holdings = await loadSquadHoldings(userId);
  const holdingsValue = roundCash(holdings.reduce((sum, row) => sum + row.value, 0));
  const totalValue = roundCash(cash + holdingsValue);
  const current = holdings.find((row) => row.playerId === playerId);
  const alreadyHeld = Boolean(current);
  const currentPlayerValue = current?.value ?? 0;
  const slot = canAddPlayer(holdings, formation, playerId, positionGroup);
  const maxCoins = maxBuyCoinsUnderCap({ cash, totalValue, currentPlayerValue });
  const maxShares = price > 0 ? maxBuyShares(maxCoins, price) : 0;
  let slotReason: string | null = slot.ok ? null : slot.reason;
  if (!slotReason && capRoomCoins(totalValue, currentPlayerValue) < MIN_ORDER_COINS) {
    slotReason = capBlockMessage(shortName, maxCoins);
  }
  return {
    formation,
    alreadyHeld,
    canBuyNewSlot: slot.ok,
    slotReason,
    maxCoins,
    maxShares,
    cash,
    totalValue,
    currentPlayerValue,
  };
}
