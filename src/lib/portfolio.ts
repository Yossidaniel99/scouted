import { asNumber, sql } from "./db";
import { round2, STARTING_CASH } from "./format";
import { seedLegacyPlayersIfNeeded } from "./universe-sync";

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
  active: boolean;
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
  await seedLegacyPlayersIfNeeded();
  const users = await sql<{ nickname: string; cash: string | number }>(
    "select nickname, cash from users where id = $1 and is_house = false limit 1",
    [userId],
  );
  const user = users[0];
  if (!user) return null;

  const holdingRows = await sql<{
    player_id: string;
    shares: number | string;
    avg_cost: string | number;
    name: string;
    short_name: string;
    current_price: string | number;
    change_pct: string | number;
    active: boolean;
  }>(
    `select h.player_id, h.shares, h.avg_cost,
            p.name, p.short_name, p.current_price, p.change_pct, p.active
     from holdings h
     join players p on p.id = h.player_id
     where h.user_id = $1
     order by (h.shares * p.current_price) desc, h.player_id asc`,
    [userId],
  );

  const holdings: HoldingView[] = holdingRows.map((row) => {
    const shares = asNumber(row.shares);
    const avgCost = asNumber(row.avg_cost);
    const price = asNumber(row.current_price);
    const value = round2(shares * price);
    const cost = round2(shares * avgCost);
    const pnl = round2(value - cost);
    return {
      playerId: row.player_id,
      name: row.name,
      shortName: row.short_name,
      shares,
      avgCost,
      price,
      value,
      pnl,
      pnlPct: cost === 0 ? 0 : round2((pnl / cost) * 100),
      changePct: asNumber(row.change_pct),
      active: row.active,
    };
  });

  const tradeRows = await sql<{
    id: string | number;
    player_id: string;
    short_name: string | null;
    side: "buy" | "sell";
    shares: number | string;
    price: string | number;
    total: string | number;
    created_at: string | Date;
  }>(
    `select t.id, t.player_id, p.short_name, t.side, t.shares, t.price, t.total, t.created_at
     from trades t
     left join players p on p.id = t.player_id
     where t.user_id = $1
     order by t.created_at desc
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
      shortName: row.short_name ?? row.player_id,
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
  await seedLegacyPlayersIfNeeded();
  const rows = await sql<{
    nickname: string;
    is_house: boolean;
    total_value: string | number;
  }>(
    `select
       u.nickname,
       u.is_house,
       round((u.cash + coalesce(sum(h.shares * p.current_price), 0))::numeric, 2) as total_value
     from users u
     left join holdings h on h.user_id = u.id
     left join players p on p.id = h.player_id
     group by u.id, u.nickname, u.is_house, u.cash, u.created_at
     order by total_value desc, u.created_at asc
     limit $1`,
    [limit],
  );

  return rows.map((row, index) => {
    const totalValue = round2(asNumber(row.total_value));
    const pnl = round2(totalValue - STARTING_CASH);
    return {
      rank: index + 1,
      nickname: row.nickname,
      totalValue,
      pnl,
      pnlPct: round2((pnl / STARTING_CASH) * 100),
      isHouse: row.is_house,
    };
  });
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
  return {
    shares: asNumber(row.shares),
    avgCost: asNumber(row.avg_cost),
  };
}
