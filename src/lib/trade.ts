import { asNumber, withTransaction } from "./db";
import { getMarket, round2 } from "./market";
import { PLAYER_BY_ID } from "./players";

export class TradeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function executeTrade(input: {
  userId: number;
  playerId: string;
  side: "buy" | "sell";
  shares: number;
}): Promise<{ cash: number; sharesOwned: number; price: number; total: number }> {
  const player = PLAYER_BY_ID.get(input.playerId);
  if (!player) throw new TradeError("Unknown player");
  if (!Number.isInteger(input.shares) || input.shares < 1 || input.shares > 5000) {
    throw new TradeError("Shares must be a whole number from 1 to 5,000");
  }

  const quote = (await getMarket()).byId[player.id];
  const price = quote.price;
  const total = round2(price * input.shares);

  return withTransaction(async (tx) => {
    const users = await tx.query<{ cash: string | number }>(
      "select cash from users where id = $1 and is_house = false for update",
      [input.userId],
    );
    const user = users.rows[0];
    if (!user) throw new TradeError("Sign in with a nickname first", 401);

    const holdings = await tx.query<{
      shares: number | string;
      avg_cost: string | number;
    }>(
      "select shares, avg_cost from holdings where user_id = $1 and player_id = $2 for update",
      [input.userId, player.id],
    );
    const currentShares = holdings.rows[0] ? asNumber(holdings.rows[0].shares) : 0;
    const currentAvg = holdings.rows[0] ? asNumber(holdings.rows[0].avg_cost) : 0;
    let cash = asNumber(user.cash);
    let nextShares = currentShares;

    if (input.side === "buy") {
      if (cash < total) throw new TradeError("Not enough coins");
      cash = round2(cash - total);
      nextShares = currentShares + input.shares;
      const nextAvg =
        nextShares === 0
          ? price
          : round2((currentShares * currentAvg + input.shares * price) / nextShares);
      if (currentShares === 0) {
        await tx.query(
          `insert into holdings (user_id, player_id, shares, avg_cost)
           values ($1, $2, $3, $4)`,
          [input.userId, player.id, nextShares, nextAvg],
        );
      } else {
        await tx.query(
          `update holdings
           set shares = $3, avg_cost = $4
           where user_id = $1 and player_id = $2`,
          [input.userId, player.id, nextShares, nextAvg],
        );
      }
    } else {
      if (currentShares < input.shares) throw new TradeError("You do not own that many shares");
      cash = round2(cash + total);
      nextShares = currentShares - input.shares;
      if (nextShares === 0) {
        await tx.query(
          "delete from holdings where user_id = $1 and player_id = $2",
          [input.userId, player.id],
        );
      } else {
        await tx.query(
          "update holdings set shares = $3 where user_id = $1 and player_id = $2",
          [input.userId, player.id, nextShares],
        );
      }
    }

    await tx.query("update users set cash = $2 where id = $1", [input.userId, cash]);
    await tx.query(
      `insert into trades (user_id, player_id, side, shares, price, total)
       values ($1, $2, $3, $4, $5, $6)`,
      [input.userId, player.id, input.side, input.shares, price, total],
    );

    return { cash, sharesOwned: nextShares, price, total };
  });
}
