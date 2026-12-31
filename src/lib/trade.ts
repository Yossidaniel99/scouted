import { asNumber, withTransaction } from "./db";
import { invalidateMarketCache } from "./market-cache";
import { isVisibleLeague } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { seedLegacyPlayersIfNeeded } from "./universe-sync";
import {
  MIN_ORDER_COINS,
  SHARE_DUST,
  isDustShares,
  maxBuyShares,
  orderTotal,
  roundCash,
  roundShares,
} from "./trade-math";
import type { PositionGroup } from "./club-meta";
import {
  buyExceedsCap,
  canAddPlayer,
  capBlockMessage,
  maxBuyCoinsUnderCap,
  parseFormation,
  type LineupHolding,
} from "./lineup";

export type TradeSide = "buy" | "sell";

export type TradeResult = {
  cash: number;
  sharesOwned: number;
  price: number;
  total: number;
  realizedPnl?: number;
  idempotentReplay?: boolean;
};

export class TradeError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function parseShareQuantity(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) {
    throw new TradeError("Enter a share quantity greater than 0");
  }
  const shares = roundShares(raw);
  if (isDustShares(shares)) {
    throw new TradeError("Share quantity is too small");
  }
  return shares;
}

/**
 * Executes a play-money trade against the house at the player's current model
 * price stored in Postgres (no peer-to-peer orderbook).
 *
 * Integrity guarantees:
 * - User row is locked FOR UPDATE; player row is locked FOR SHARE so the
 *   price and active flag are read consistently inside the transaction.
 * - Optional idempotencyKey prevents duplicate execution on retries / double-clicks.
 * - Inactive players (left the tradeable leagues) are sell-only so existing holders can exit.
 * - Share quantities may be fractional (6 decimal places). Dust below 0.000001 closes the lot.
 */
export async function executeTrade(input: {
  userId: number;
  playerId: string;
  side: TradeSide;
  shares: number;
  idempotencyKey?: string;
}): Promise<TradeResult> {
  const requestedShares = parseShareQuantity(input.shares);

  const idemKey =
    input.idempotencyKey && input.idempotencyKey.trim().length > 0
      ? input.idempotencyKey.trim().slice(0, 128)
      : null;

  await seedLegacyPlayersIfNeeded();

  const result = await withTransaction(async (tx) => {
    // 1) Lock user row first (consistent lock ordering)
    // Humans trade from a session. Labeled bots use this same function and limits.
    const users = await tx.query<{
      id: number;
      cash: string | number;
      is_bot: boolean;
      formation: string | null;
    }>(
      `select id, cash, is_bot, formation
       from users
       where id = $1 and (is_house = false or is_bot = true)
       for update`,
      [input.userId],
    );
    const user = users.rows[0];
    if (!user) throw new TradeError("Sign in to trade", 401);

    // 2) Idempotency check inside the user lock
    if (idemKey) {
      const existing = await tx.query<{
        player_id: string;
        price: string | number;
        total: string | number;
      }>(
        `select player_id, price, total
         from trades
         where user_id = $1 and idempotency_key = $2
         limit 1`,
        [input.userId, idemKey],
      );
      if (existing.rows[0]) {
        const holdingNow = await tx.query<{ shares: number | string }>(
          "select shares from holdings where user_id = $1 and player_id = $2",
          [input.userId, existing.rows[0].player_id],
        );
        return {
          cash: asNumber(user.cash),
          sharesOwned: holdingNow.rows[0] ? asNumber(holdingNow.rows[0].shares) : 0,
          price: asNumber(existing.rows[0].price),
          total: asNumber(existing.rows[0].total),
          idempotentReplay: true,
        };
      }
    }

    // 3) Read current price and active flag INSIDE the transaction lock
    // Old duplicate URLs resolve to the canonical legacy player.
    const redirect = await tx.query<{ merged_into: string | null }>(
      "select merged_into from players where id = $1",
      [input.playerId],
    );
    const canonicalId = redirect.rows[0]?.merged_into ?? input.playerId;
    const players = await tx.query<{
      id: string;
      short_name: string;
      current_price: string | number;
      active: boolean;
      price_valued: boolean;
      rebase_pending: boolean;
      league_id: number | null;
      position_group: PositionGroup;
    }>(
      "select id, short_name, current_price, active, price_valued, rebase_pending, league_id, position_group from players where id = $1 for share",
      [canonicalId],
    );
    const player = players.rows[0];
    if (!player) throw new TradeError("Unknown player", 404);

    if (input.side === "buy" && !player.active) {
      throw new TradeError(
        "This player is no longer active in the tradeable leagues. Existing holders can still sell.",
        400,
      );
    }

    if (input.side === "buy" && !isVisibleLeague(player.league_id, extraLeaguesEnabled())) {
      throw new TradeError(
        "This player is not in the current tradeable universe. Existing holders can still sell.",
        400,
      );
    }

    if (user.is_bot && !isVisibleLeague(player.league_id, extraLeaguesEnabled())) {
      throw new TradeError(
        "Bots do not trade players outside the visible universe.",
        400,
      );
    }

    if (input.side === "buy" && (!player.price_valued || player.rebase_pending)) {
      throw new TradeError(
        "Valuation coming soon — buying is paused until this player is model-valued.",
        400,
      );
    }

    const price = asNumber(player.current_price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new TradeError("Player price unavailable", 400);
    }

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
    let shares = requestedShares;

    const squadRows = await tx.query<{
      player_id: string;
      shares: string | number;
      current_price: string | number;
      position_group: PositionGroup;
    }>(
      `select h.player_id, h.shares, p.current_price, p.position_group
       from holdings h
       join players p on p.id = h.player_id
       where h.user_id = $1`,
      [input.userId],
    );
    const squad: LineupHolding[] = squadRows.rows.map((row) => ({
      playerId: row.player_id,
      positionGroup: row.position_group,
      value: roundCash(asNumber(row.shares) * asNumber(row.current_price)),
    }));
    const holdingsValue = roundCash(squad.reduce((sum, row) => sum + row.value, 0));
    const totalValue = roundCash(cash + holdingsValue);
    const currentPlayerValue = roundCash(currentShares * price);
    const formation = parseFormation(user.formation);

    if (input.side === "sell") {
      if (isDustShares(currentShares)) {
        throw new TradeError("You do not own that many shares");
      }
      const sellAll = requestedShares + SHARE_DUST >= currentShares;
      if (!sellAll && requestedShares - currentShares > SHARE_DUST) {
        throw new TradeError("You do not own that many shares");
      }
      shares = sellAll ? roundShares(currentShares) : requestedShares;
    } else {
      const slot = canAddPlayer(squad, formation, player.id, player.position_group);
      if (!slot.ok) throw new TradeError(slot.reason);
      const cashAffordable = maxBuyShares(cash, price);
      if (shares - cashAffordable > SHARE_DUST) {
        throw new TradeError("Not enough play money");
      }
      const capCoins = maxBuyCoinsUnderCap({
        cash,
        totalValue,
        currentPlayerValue,
      });
      const affordable = maxBuyShares(Math.min(cash, capCoins), price);
      if (shares - affordable > SHARE_DUST) {
        throw new TradeError(capBlockMessage(player.short_name, capCoins));
      }
    }

    const total = orderTotal(price, shares);
    const sellingAll =
      input.side === "sell" && roundShares(currentShares - shares) < SHARE_DUST;
    if (total < MIN_ORDER_COINS && !sellingAll) {
      throw new TradeError("Minimum order is €1,000");
    }
    if (!(total > 0)) {
      throw new TradeError("Order value is too small");
    }

    if (input.side === "buy") {
      if (cash + 1e-12 < total) throw new TradeError("Not enough play money");
      if (
        buyExceedsCap({
          totalValue,
          currentPlayerValue,
          buyTotal: total,
        })
      ) {
        throw new TradeError(
          capBlockMessage(
            player.short_name,
            maxBuyCoinsUnderCap({ cash, totalValue, currentPlayerValue }),
          ),
        );
      }
      cash = roundCash(cash - total);
      nextShares = roundShares(currentShares + shares);
      const nextAvg =
        nextShares === 0
          ? price
          : roundCash((currentShares * currentAvg + shares * price) / nextShares);
      if (isDustShares(currentShares)) {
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
      cash = roundCash(cash + total);
      nextShares = roundShares(currentShares - shares);
      if (isDustShares(nextShares)) {
        nextShares = 0;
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
      `insert into trades (user_id, player_id, side, shares, price, total, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [input.userId, player.id, input.side, shares, price, total, idemKey],
    );
    // Bot volume is excluded so computer traders cannot reshape "hot" lists,
    // career-backfill priority, or anything a human pays. Prices never move on trades.
    if (!user.is_bot) {
      await tx.query(
        "update players set traded_volume_7d = traded_volume_7d + $2 where id = $1",
        [player.id, total],
      );
    }

    await tx.query(
      `update users u
       set portfolio_value = round((
         u.cash + coalesce((
           select sum(h.shares * p.current_price)
           from holdings h
           join players p on p.id = h.player_id
           where h.user_id = u.id
         ), 0)
       )::numeric, 6)
       where u.id = $1`,
      [input.userId],
    );

    return {
      cash,
      sharesOwned: nextShares,
      price,
      total,
      realizedPnl: input.side === "sell" ? roundCash((price - currentAvg) * shares) : 0,
    };
  });
  invalidateMarketCache();
  const { scheduleStandingsRefresh } = await import("./standings-refresh");
  scheduleStandingsRefresh("trade");
  return result;
}
