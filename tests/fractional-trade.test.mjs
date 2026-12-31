import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { executeTrade, TradeError } = await import("../src/lib/trade.ts");
const { getPortfolio } = await import("../src/lib/portfolio.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");
const {
  MIN_ORDER_COINS,
  maxBuyShares,
  orderTotal,
  roundCash,
  roundShares,
} = await import("../src/lib/trade-math.ts");

async function insertPlayer(id, price) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value
    ) values (
      $1, $2, $2, 'TP', 24, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, $3, $3, $2, $3
    )
    on conflict (id) do nothing`,
    [id, id, price],
  );
}

async function insertHuman(nickname, cash = STARTING_CASH) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $3, false, false, true)
     returning id, cash`,
    [nickname, nickname.toLowerCase(), cash],
  );
  return { id: Number(rows[0].id), cash: Number(rows[0].cash) };
}

test("share and cash rounding keep 6 decimal places", () => {
  assert.equal(roundShares(0.1234564), 0.123456);
  assert.equal(roundShares(0.1234565), 0.123457);
  assert.equal(roundCash(1.2345674), 1.234567);
  assert.equal(orderTotal(171.17, 0.05), 8.5585);
  assert.equal(MIN_ORDER_COINS, 0.001);
  const affordable = maxBuyShares(10, 171.17);
  assert.ok(affordable > 0 && affordable < 1);
  assert.ok(orderTotal(171.17, affordable) <= 10);
});

test("fractional buy, min order, rounding, sell-all, and P&L vs starting cash", async () => {
  await insertPlayer("fracstar", 171.17);
  const user = await insertHuman("FracOne");
  assert.equal(user.cash, STARTING_CASH);

  await assert.rejects(
    () =>
      executeTrade({
        userId: user.id,
        playerId: "fracstar",
        side: "buy",
        shares: 0.000001,
      }),
    (error) => error instanceof TradeError && /Minimum order/.test(error.message),
  );

  const bought = await executeTrade({
    userId: user.id,
    playerId: "fracstar",
    side: "buy",
    shares: 0.01,
  });
  assert.equal(bought.price, 171.17);
  assert.equal(bought.sharesOwned, 0.01);
  assert.equal(bought.total, 1.7117);
  assert.equal(bought.cash, roundCash(STARTING_CASH - 1.7117));

  const holding = await sql(
    "select shares, avg_cost from holdings where user_id = $1 and player_id = 'fracstar'",
    [user.id],
  );
  assert.equal(Number(holding[0].shares), 0.01);
  assert.equal(Number(holding[0].avg_cost), 171.17);

  const afterBuy = await getPortfolio(user.id);
  assert.ok(afterBuy);
  assert.equal(afterBuy.cash, bought.cash);
  assert.equal(afterBuy.holdings[0].shares, 0.01);
  assert.equal(afterBuy.pnl, roundCash(afterBuy.totalValue - STARTING_CASH));
  assert.ok(Math.abs(afterBuy.pnl) < 0.000001);

  await sql("update players set current_price = 180 where id = 'fracstar'");
  const marked = await getPortfolio(user.id);
  assert.ok(marked);
  assert.ok(marked.pnl > 0);
  assert.equal(marked.pnl, roundCash(marked.totalValue - STARTING_CASH));

  const soldPart = await executeTrade({
    userId: user.id,
    playerId: "fracstar",
    side: "sell",
    shares: 0.004,
  });
  assert.equal(soldPart.sharesOwned, 0.006);
  assert.equal(soldPart.total, orderTotal(180, 0.004));

  const soldAll = await executeTrade({
    userId: user.id,
    playerId: "fracstar",
    side: "sell",
    shares: 0.006,
  });
  assert.equal(soldAll.sharesOwned, 0);
  const leftover = await sql(
    "select shares from holdings where user_id = $1 and player_id = 'fracstar'",
    [user.id],
  );
  assert.equal(leftover.length, 0);

  const closed = await getPortfolio(user.id);
  assert.ok(closed);
  assert.equal(closed.holdings.length, 0);
  assert.equal(closed.pnl, roundCash(closed.cash - STARTING_CASH));
});

test("sell-all accepts a quantity at the held size and dust closes the lot", async () => {
  await insertPlayer("fracdust", 20);
  const user = await insertHuman("FracTwo");
  await executeTrade({
    userId: user.id,
    playerId: "fracdust",
    side: "buy",
    shares: 0.1,
  });
  const sold = await executeTrade({
    userId: user.id,
    playerId: "fracdust",
    side: "sell",
    shares: 0.1000004,
  });
  assert.equal(sold.sharesOwned, 0);
});

test("reset migration archives trades, restores starting cash, and does not run twice", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations"))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files.filter((name) => name < "021_play_money_reset.sql")) {
      await db.exec(await readFile(`migrations/${file}`, "utf8"));
    }

    const user = await db.query(
      `insert into users (nickname, nickname_normalized, cash, is_house, is_bot)
       values ('ResetMe', 'resetme', 42, false, false)
       returning id`,
    );
    const userId = user.rows[0].id;
    await db.query(
      `insert into players (
        id, name, short_name, initials, age, nationality, flag,
        position, position_group, club, club_short, club_color, league_id, league,
        active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value
      ) values (
        'resetkid', 'Reset Kid', 'Kid', 'RK', 21, 'Spain', '',
        'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
        true, false, true, false, 12.5, 12.5, 'reset kid', 12.5
      )`,
    );
    await db.query(
      `insert into holdings (user_id, player_id, shares, avg_cost)
       values ($1, 'resetkid', 1.25, 12.5)`,
      [userId],
    );
    await db.query(
      `insert into trades (user_id, player_id, side, shares, price, total)
       values ($1, 'resetkid', 'buy', 1.25, 12.5, 15.625)`,
      [userId],
    );
    await db.query(
      `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
       values ('resetkid', '2026-12-30', 12.5, 0, '{}'::jsonb, 'daily')`,
    );
    const priceBefore = await db.query("select current_price from players where id = 'resetkid'");

    await db.exec(await readFile("migrations/021_play_money_reset.sql", "utf8"));

    const after = await db.query("select cash from users where id = $1", [userId]);
    assert.equal(Number(after.rows[0].cash), 10);
    const holdings = await db.query("select count(*)::int as cnt from holdings");
    assert.equal(holdings.rows[0].cnt, 0);
    const liveTrades = await db.query("select count(*)::int as cnt from trades");
    assert.equal(liveTrades.rows[0].cnt, 0);
    const archived = await db.query("select shares, total from trades_archive where user_id = $1", [userId]);
    assert.equal(archived.rows.length, 1);
    assert.equal(Number(archived.rows[0].shares), 1.25);
    const priceAfter = await db.query("select current_price from players where id = 'resetkid'");
    assert.equal(Number(priceAfter.rows[0].current_price), Number(priceBefore.rows[0].current_price));
    const history = await db.query(
      "select price from price_history where player_id = 'resetkid' and price_date = '2026-12-30'",
    );
    assert.equal(Number(history.rows[0].price), 12.5);
    const marker = await db.query("select value from game_meta where key = 'play_money_reset_v1'");
    assert.equal(marker.rows[0].value, "1");

    await db.query("update users set cash = 7 where id = $1", [userId]);
    await db.query(
      `insert into holdings (user_id, player_id, shares, avg_cost)
       values ($1, 'resetkid', 0.2, 12.5)`,
      [userId],
    );
    await db.query(
      `insert into trades (user_id, player_id, side, shares, price, total)
       values ($1, 'resetkid', 'buy', 0.2, 12.5, 2.5)`,
      [userId],
    );

    await db.exec(await readFile("migrations/021_play_money_reset.sql", "utf8"));

    const guarded = await db.query("select cash from users where id = $1", [userId]);
    assert.equal(Number(guarded.rows[0].cash), 7);
    const keptHoldings = await db.query(
      "select shares from holdings where user_id = $1 and player_id = 'resetkid'",
      [userId],
    );
    assert.equal(Number(keptHoldings.rows[0].shares), 0.2);
    const keptTrades = await db.query("select count(*)::int as cnt from trades where user_id = $1", [userId]);
    assert.equal(keptTrades.rows[0].cnt, 1);
  } finally {
    await db.close();
  }
});
