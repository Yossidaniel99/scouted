import type { BotParams } from "./bot-roster";
import type { PositionGroup } from "./club-meta";
import {
  DEFAULT_FORMATION,
  MAX_DISTINCT_PLAYERS,
  canAddPlayer,
  maxBuyCoinsUnderCap,
  parseFormation,
  type FormationId,
} from "./lineup";
import {
  MIN_ORDER_COINS,
  SHARE_DUST,
  isDustShares,
  maxBuyShares,
  orderTotal,
  roundCash,
  roundShares,
} from "./trade-math";

export type MarketCandidate = {
  id: string;
  price: number;
  age: number | null;
  leagueId: number | null;
  changePct: number;
  weekChangePct: number;
  rating: number | null;
  modelValue: number | null;
  active: boolean;
  valued: boolean;
  positionGroup?: PositionGroup;
};

export type BotHolding = {
  playerId: string;
  shares: number;
  avgCost: number;
  price: number;
  positionGroup?: PositionGroup;
};

export type BotDecision = {
  playerId: string;
  side: "buy" | "sell";
  shares: number;
};

function scoreCandidate(params: BotParams, player: MarketCandidate): number | null {
  if (!player.active || !player.valued || !(player.price > 0)) return null;
  if (player.price < params.minPrice || player.price > params.maxPrice) return null;
  if (params.leagueId != null && player.leagueId !== params.leagueId) return null;

  switch (params.persona) {
    case "wonderkid":
      if (player.age == null || player.age > (params.ageMax ?? 21)) return null;
      return (22 - player.age) * 10 + Math.max(0, 40 - player.price);
    case "bluechip":
      if (player.price < params.minPrice) return null;
      return player.price;
    case "momentum":
      if (player.changePct <= 0 && player.weekChangePct <= 0) return null;
      return player.changePct * 2 + player.weekChangePct;
    case "contrarian":
      if (player.changePct >= 0 && player.weekChangePct >= 0) return null;
      return -(player.changePct * 2 + player.weekChangePct);
    case "value": {
      if (player.modelValue == null || !(player.modelValue > 0)) return null;
      const discount = (player.modelValue - player.price) / player.modelValue;
      if (discount <= 0.01) return null;
      return discount * 100;
    }
    case "league":
      return player.price * 0.2 + (player.rating ?? 6.5) * 8;
    case "form":
      if (player.rating == null || player.rating < (params.minRating ?? 7)) return null;
      return player.rating * 20 + player.changePct;
    default:
      return null;
  }
}

function holdingGroup(holding: BotHolding, market: Map<string, MarketCandidate>): PositionGroup {
  return holding.positionGroup ?? market.get(holding.playerId)?.positionGroup ?? "MF";
}

function candidateGroup(player: MarketCandidate): PositionGroup {
  return player.positionGroup ?? "MF";
}

export function chooseBotTrade(input: {
  cash: number;
  params: BotParams;
  holdings: BotHolding[];
  market: MarketCandidate[];
  salt?: number;
  formation?: FormationId | string | null;
}): BotDecision | null {
  const { cash, params, holdings, market } = input;
  const byId = new Map(market.map((row) => [row.id, row]));
  const formation = parseFormation(input.formation ?? DEFAULT_FORMATION);
  const squad = holdings.map((holding) => ({
    playerId: holding.playerId,
    positionGroup: holdingGroup(holding, byId),
    value: roundCash(holding.shares * (byId.get(holding.playerId)?.price ?? holding.price)),
  }));
  const holdingsValue = roundCash(squad.reduce((sum, row) => sum + row.value, 0));
  const totalValue = roundCash(cash + holdingsValue);
  const maxHoldings = Math.min(params.maxHoldings, MAX_DISTINCT_PLAYERS);

  const sellable = holdings
    .map((holding) => {
      const quote = byId.get(holding.playerId);
      const price = quote?.price ?? holding.price;
      const gainPct = holding.avgCost > 0 ? ((price - holding.avgCost) / holding.avgCost) * 100 : 0;
      const personaBreak =
        params.persona === "wonderkid" && quote?.age != null && quote.age > (params.ageMax ?? 21);
      const faded =
        (params.persona === "momentum" || params.persona === "form") &&
        (quote?.changePct ?? 0) < -1.5;
      return { holding, price, gainPct, personaBreak, faded };
    })
    .filter((row) => row.holding.shares > 0 && row.price > 0)
    .sort((a, b) => b.gainPct - a.gainPct);

  const topSell = sellable[0];
  if (
    topSell &&
    (topSell.gainPct >= params.sellGainPct || topSell.personaBreak || topSell.faded)
  ) {
    const held = roundShares(topSell.holding.shares);
    let shares = roundShares(held * 0.5);
    if (isDustShares(shares) || orderTotal(topSell.price, shares) < MIN_ORDER_COINS) {
      shares = held;
    }
    shares = Math.min(shares, held);
    if (isDustShares(shares)) return null;
    return {
      playerId: topSell.holding.playerId,
      side: "sell",
      shares,
    };
  }

  if (holdings.length >= maxHoldings) return null;

  const held = new Set(holdings.map((row) => row.playerId));
  const ranked = market
    .filter((player) => !held.has(player.id))
    .filter((player) => canAddPlayer(squad, formation, player.id, candidateGroup(player)).ok)
    .map((player) => ({ player, score: scoreCandidate(params, player) }))
    .filter((row): row is { player: MarketCandidate; score: number } => row.score != null)
    .sort((a, b) => b.score - a.score || a.player.id.localeCompare(b.player.id));

  if (ranked.length === 0) return null;
  const pickIndex = Math.abs(input.salt ?? 0) % Math.min(5, ranked.length);
  const target = ranked[pickIndex]!.player;
  const spendable = cash * (1 - params.cashReservePct);
  const capCoins = maxBuyCoinsUnderCap({
    cash,
    totalValue,
    currentPlayerValue: 0,
  });
  const budget = Math.min(spendable, cash * params.buyBudgetPct * 2.4, capCoins);
  if (budget < MIN_ORDER_COINS) return null;
  const affordable = maxBuyShares(Math.min(budget, cash, capCoins), target.price);
  let shares = roundShares(Math.min(affordable, budget / target.price));
  if (shares - affordable > SHARE_DUST) shares = affordable;
  if (isDustShares(shares) || orderTotal(target.price, shares) < MIN_ORDER_COINS) return null;
  if (orderTotal(target.price, shares) > cash) return null;
  if (orderTotal(target.price, shares) - capCoins > 1e-9) return null;
  return { playerId: target.id, side: "buy", shares };
}
