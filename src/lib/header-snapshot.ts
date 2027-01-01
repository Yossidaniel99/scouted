import { asNumber, sql } from "./db";
import { round2, round6 } from "./format";

export async function readHeaderSnapshot(userId: number): Promise<{
  cash: number;
  portfolioValue: number;
  dayChangePct: number;
}> {
  const rows = await sql<{
    cash: string | number;
    portfolio_value: string | number | null;
    holdings_value: string | number | null;
    prev_holdings: string | number | null;
  }>(
    `select
       u.cash,
       u.portfolio_value,
       coalesce(sum(h.shares * p.current_price), 0) as holdings_value,
       coalesce(sum(h.shares * p.prev_price), 0) as prev_holdings
     from users u
     left join holdings h on h.user_id = u.id
     left join players p on p.id = h.player_id
     where u.id = $1
     group by u.cash, u.portfolio_value`,
    [userId],
  );
  const cash = asNumber(rows[0]?.cash ?? 0);
  const holdings = asNumber(rows[0]?.holdings_value ?? 0);
  const prevHoldings = asNumber(rows[0]?.prev_holdings ?? 0);
  const portfolioValue = round6(asNumber(rows[0]?.portfolio_value ?? cash + holdings));
  const previous = round6(cash + prevHoldings);
  const dayChangePct = previous > 0 ? round2(((portfolioValue - previous) / previous) * 100) : 0;
  return { cash, portfolioValue, dayChangePct };
}
