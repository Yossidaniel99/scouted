import { asNumber, sql } from "./db";
import { getMarket, round2, STARTING_CASH } from "./market";
import { PLAYER_BY_ID } from "./players";

export type HoldingView = {
  playerId: string;
  name: string;
  shortName: string;
  shares: number;
  avgCost: number;
  price: number;
  value: number;
  pnl: number;
  pnlPct: number;
  changePct: number;
};

export type PortfolioView = {
  nickname: string;
  cash: number;
  holdingsValue: number;
  totalValue: number;
  pnl: number;
  pnlPct: number;
  holdings: HoldingView[];
  trades: TradeView[];
};

export type TradeView = {
  id: number;
  playerId: string;
  shortName: string;
  side: "buy" | "sell";
  shares: number;
  price: number;
  total: number;
  createdAt: string;
};

export type LeaderboardRow = {
  rank: number;
  nickname: string;
  totalValue: number;
  pnl: number;
  pnlPct: number;
  isHouse: boolean;
};

export async function getPortfolio(userId: number): Promise<PortfolioView | null> {
  const users = await sql<{ nickname: string; cash: string | number }>(
    "select nickname, cash from users where id = $1 and is_house = false limit 1",
    [userId],
  );
  const user = users[0];
  if (!user) return null;

  const market = await getMarket();
  const holdingRows = await sql<{
    player_id: string;
    shares: number | string;
    avg_cost: string | number;
  }>(
    "select player_id, shares, avg_cost from holdings where user_id = $1 order by player_id",
    [userId],
  );

  const holdings: HoldingView[] = holdingRows.flatMap((row) => {
    const quote = market.byId[row.player_id];
    const player = PLAYER_BY_ID.get(row.player_id);
    if (!quote || !player) return [];
    const shares = asNumber(row.shares);
    const avgCost = asNumber(row.avg_cost);
    const value = round2(shares * quote.price);
    const cost = round2(shares * avgCost);
    const pnl = round2(value - cost);
    return [
      {
        playerId: player.id,
        name: player.name,
        shortName: player.shortName,
        shares,
        avgCost,
        price: quote.price,
        value,
        pnl,
        pnlPct: cost === 0 ? 0 : round2((pnl / cost) * 100),
        changePct: quote.changePct,
      },
    ];
  });

  holdings.sort((a, b) => b.value - a.value);

  const tradeRows = await sql<{
    id: string | number;
    player_id: string;
    side: "buy" | "sell";
    shares: number | string;
    price: string | number;
    total: string | number;
    created_at: string | Date;
  }>(
    `select id, player_id, side, shares, price, total, created_at
     from trades
     where user_id = $1
     order by created_at desc
     limit 20`,
    [userId],
  );

  const cash = asNumber(user.cash);
  const holdingsValue = round2(holdings.reduce((sum, row) => sum + row.value, 0));
  const totalValue = round2(cash + holdingsValue);
  const pnl = round2(totalValue - STARTING_CASH);

  return {
    nickname: user.nickname,
    cash,
    holdingsValue,
    totalValue,
    pnl,
    pnlPct: round2((pnl / STARTING_CASH) * 100),
    holdings,
    trades: tradeRows.map((row) => ({
      id: asNumber(row.id),
      playerId: row.player_id,
      shortName: PLAYER_BY_ID.get(row.player_id)?.shortName ?? row.player_id,
      side: row.side,
      shares: asNumber(row.shares),
      price: asNumber(row.price),
      total: asNumber(row.total),
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : String(row.created_at),
    })),
  };
}

export async function getLeaderboard(limit = 50): Promise<LeaderboardRow[]> {
  const market = await getMarket();
  const users = await sql<{
    id: string | number;
    nickname: string;
    cash: string | number;
    is_house: boolean;
  }>(
    `select id, nickname, cash, is_house
     from users
     order by created_at asc
     limit 1000`,
  );
  const holdings = await sql<{
    user_id: string | number;
    player_id: string;
    shares: number | string;
  }>("select user_id, player_id, shares from holdings");

  const valueByUser = new Map<number, number>();
  for (const row of holdings) {
    const price = market.byId[row.player_id]?.price ?? 0;
    const userId = asNumber(row.user_id);
    valueByUser.set(
      userId,
      (valueByUser.get(userId) ?? 0) + asNumber(row.shares) * price,
    );
  }

  const ranked = users
    .map((user) => {
      const totalValue = round2(asNumber(user.cash) + (valueByUser.get(asNumber(user.id)) ?? 0));
      const pnl = round2(totalValue - STARTING_CASH);
      return {
        nickname: user.nickname,
        totalValue,
        pnl,
        pnlPct: round2((pnl / STARTING_CASH) * 100),
        isHouse: Boolean(user.is_house),
      };
    })
    .sort((a, b) => b.totalValue - a.totalValue || a.nickname.localeCompare(b.nickname))
    .slice(0, limit)
    .map((row, index) => ({ ...row, rank: index + 1 }));

  return ranked;
}

export async function getHolding(
  userId: number,
  playerId: string,
): Promise<{ shares: number; avgCost: number } | null> {
  const rows = await sql<{ shares: number | string; avg_cost: string | number }>(
    "select shares, avg_cost from holdings where user_id = $1 and player_id = $2 limit 1",
    [userId, playerId],
  );
  const row = rows[0];
  if (!row) return null;
  return { shares: asNumber(row.shares), avgCost: asNumber(row.avg_cost) };
}
