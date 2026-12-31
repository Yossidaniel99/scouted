import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";

process.env.PGLITE_MEMORY = "1";

const {
  chainEqualWeight,
  indexReturnPct,
  vsIndex,
  INDEX_REBASE_LEVEL,
} = await import("../src/lib/exchange-index.ts");
const { chooseBotTrade } = await import("../src/lib/bot-strategy.ts");
const { buildBotHandles, buildBotParams, TARGET_BOT_COUNT } = await import("../src/lib/bot-roster.ts");
const { botsEnabled } = await import("../src/lib/bots-enabled.ts");

test("equal-weight index chains average price relatives and rebases at 100", () => {
  const day0 = new Map([
    ["a", 10],
    ["b", 20],
  ]);
  const day1 = new Map([
    ["a", 11],
    ["b", 18],
  ]);
  const step = chainEqualWeight(INDEX_REBASE_LEVEL, day0, day1);
  // mean(11/10, 18/20) = mean(1.1, 0.9) = 1.0
  assert.equal(step.count, 2);
  assert.equal(Number(step.level.toFixed(6)), 100);
  assert.equal(Number(step.dailyReturnPct.toFixed(6)), 0);

  const day2 = new Map([
    ["a", 12.1],
    ["b", 18],
    ["c", 50],
  ]);
  const step2 = chainEqualWeight(step.level, day1, day2);
  // c is new, so only a and b count: mean(12.1/11, 18/18) = 1.05
  assert.equal(step2.count, 2);
  assert.equal(Number(step2.level.toFixed(6)), 105);
  assert.equal(indexReturnPct(100, 105), 5);
  assert.deepEqual(vsIndex(7.5, 5), { deltaPct: 2.5, beating: true });
  assert.deepEqual(vsIndex(3, 5), { deltaPct: -2, beating: false });
});

test("each bot is limited to 1 or 2 trades per Asia/Jerusalem day", () => {
  const handles = buildBotHandles(12);
  for (const handle of handles) {
    const params = buildBotParams(handle, "value");
    assert.ok(params.dailyTradeLimit === 1 || params.dailyTradeLimit === 2);
  }
});

test("bot roster has about 300 original handles within nickname rules", () => {
  const handles = buildBotHandles(TARGET_BOT_COUNT);
  assert.equal(handles.length, 300);
  assert.equal(new Set(handles.map((name) => name.toLowerCase())).size, 300);
  for (const handle of handles) {
    assert.match(handle, /^[A-Za-z0-9_]{3,16}$/);
  }
});

test("bot strategy respects cash, holdings, and persona filters", () => {
  const market = [
    {
      id: "kid",
      price: 12,
      age: 19,
      leagueId: 39,
      changePct: 1.2,
      weekChangePct: 2,
      rating: 7.4,
      modelValue: 14,
      active: true,
      valued: true,
      positionGroup: "FW",
    },
    {
      id: "star",
      price: 160,
      age: 28,
      leagueId: 140,
      changePct: -2,
      weekChangePct: -3,
      rating: 7.8,
      modelValue: 150,
      active: true,
      valued: true,
      positionGroup: "FW",
    },
  ];
  const kidBuy = chooseBotTrade({
    cash: 10000,
    params: {
      persona: "wonderkid",
      dailyTradeLimit: 1,
      cashReservePct: 0.1,
      maxHoldings: 5,
      buyBudgetPct: 0.12,
      minPrice: 2,
      maxPrice: 40,
      ageMax: 21,
      minRating: null,
      leagueId: null,
      sellGainPct: 10,
    },
    holdings: [],
    market,
  });
  assert.equal(kidBuy?.playerId, "kid");
  assert.equal(kidBuy?.side, "buy");
  assert.ok((kidBuy?.shares ?? 0) > 0);

  const fractional = chooseBotTrade({
    cash: 10,
    params: {
      persona: "bluechip",
      dailyTradeLimit: 1,
      cashReservePct: 0.1,
      maxHoldings: 5,
      buyBudgetPct: 0.12,
      minPrice: 40,
      maxPrice: 200,
      ageMax: null,
      minRating: null,
      leagueId: null,
      sellGainPct: 10,
    },
    holdings: [],
    market,
  });
  assert.equal(fractional?.playerId, "star");
  assert.equal(fractional?.side, "buy");
  assert.ok((fractional?.shares ?? 0) > 0);
  assert.ok((fractional?.shares ?? 0) < 1);

  const broke = chooseBotTrade({
    cash: 0.0004,
    params: {
      persona: "bluechip",
      dailyTradeLimit: 1,
      cashReservePct: 0.1,
      maxHoldings: 5,
      buyBudgetPct: 0.12,
      minPrice: 40,
      maxPrice: 200,
      ageMax: null,
      minRating: null,
      leagueId: null,
      sellGainPct: 10,
    },
    holdings: [],
    market,
  });
  assert.equal(broke, null);
});

test("BOTS_ENABLED defaults on and can be switched off", () => {
  const previous = process.env.BOTS_ENABLED;
  delete process.env.BOTS_ENABLED;
  assert.equal(botsEnabled(), true);
  process.env.BOTS_ENABLED = "false";
  assert.equal(botsEnabled(), false);
  process.env.BOTS_ENABLED = "true";
  assert.equal(botsEnabled(), true);
  if (previous == null) delete process.env.BOTS_ENABLED;
  else process.env.BOTS_ENABLED = previous;
});

test("migration resets fabricated house books and keeps human rows intact", async () => {
  const db = new PGlite();
  try {
    const files = (await readdir("migrations"))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files.filter((name) => name < "014_bots_and_index.sql")) {
      await db.exec(await readFile(`migrations/${file}`, "utf8"));
    }
    await db.query(
      "insert into users (nickname, nickname_normalized, cash, is_house) values ('HumanOne', 'humanone', 10000, false)",
    );
    const beforeHouse = await db.query(
      "select cash from users where nickname_normalized = 'northbank'",
    );
    assert.notEqual(Number(beforeHouse.rows[0].cash), 10000);

    await db.exec(await readFile("migrations/014_bots_and_index.sql", "utf8"));

    const house = await db.query(
      "select cash, is_bot, is_house from users where nickname_normalized = 'northbank'",
    );
    assert.equal(Number(house.rows[0].cash), 10000);
    assert.equal(house.rows[0].is_bot, true);
    const holdings = await db.query(
      "select count(*)::int as cnt from holdings h join users u on u.id = h.user_id where u.is_bot = true",
    );
    assert.equal(holdings.rows[0].cnt, 0);
    const human = await db.query(
      "select cash, is_bot from users where nickname_normalized = 'humanone'",
    );
    assert.equal(Number(human.rows[0].cash), 10000);
    assert.equal(human.rows[0].is_bot, false);
  } finally {
    await db.close();
  }
});

test("bot trades use the same limits, cannot backdate, and cannot move prices", async () => {
  const { sql } = await import("../src/lib/db.ts");
  const { executeTrade, TradeError } = await import("../src/lib/trade.ts");
  const { seedBotsIfNeeded, runBotTradingRound } = await import("../src/lib/bots.ts");
  const { rebuildIndexHistory } = await import("../src/lib/exchange-index.ts");

  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value
    ) values (
      'testkid', 'Test Kid', 'Kid', 'TK', 19, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, 20.0000, 20.0000, 'test kid', 24.0000
    )
    on conflict (id) do nothing`,
  );
  const seeded = await seedBotsIfNeeded();
  assert.ok(seeded.total >= 6);

  const bots = await sql(
    "select id, cash, created_at from users where is_bot = true order by id asc limit 1",
  );
  const botId = Number(bots[0].id);
  assert.equal(Number(bots[0].cash), 10);

  await assert.rejects(
    () =>
      executeTrade({
        userId: botId,
        playerId: "testkid",
        side: "buy",
        shares: 0,
      }),
    (error) => error instanceof TradeError && /greater than 0/.test(error.message),
  );

  await assert.rejects(
    () =>
      executeTrade({
        userId: botId,
        playerId: "testkid",
        side: "buy",
        shares: 1,
      }),
    (error) => error instanceof TradeError && /Not enough play money/.test(error.message),
  );

  const priceBefore = await sql("select current_price, traded_volume_7d from players where id = 'testkid'");
  const launchedAt = Date.now() - 2000;
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value
    ) values (
      'eredivisie-kid', 'Eredivisie Kid', 'Kid', 'EK', 20, 'Netherlands', '',
      'FW', 'FW', 'Test NL', 'TNL', '#333333', 88, 'Eredivisie',
      true, false, true, false, 12.0000, 12.0000, 'eredivisie kid', 12.0000
    )
    on conflict (id) do nothing`,
  );
  await assert.rejects(
    () =>
      executeTrade({
        userId: botId,
        playerId: "eredivisie-kid",
        side: "buy",
        shares: 1,
      }),
    (error) => error instanceof TradeError && /visible universe|tradeable universe/.test(error.message),
  );

  const bought = await executeTrade({
    userId: botId,
    playerId: "testkid",
    side: "buy",
    shares: 0.1,
  });
  assert.equal(bought.price, 20);
  assert.equal(bought.sharesOwned, 0.1);

  const priceAfter = await sql("select current_price, traded_volume_7d from players where id = 'testkid'");
  assert.equal(Number(priceAfter[0].current_price), Number(priceBefore[0].current_price));
  assert.equal(Number(priceAfter[0].traded_volume_7d), Number(priceBefore[0].traded_volume_7d));

  const trade = await sql(
    "select created_at, price from trades where user_id = $1 order by id desc limit 1",
    [botId],
  );
  const createdAt = new Date(trade[0].created_at).getTime();
  assert.ok(createdAt >= launchedAt);
  assert.ok(createdAt <= Date.now() + 2000);
  assert.equal(Number(trade[0].price), 20);

  const human = await sql(
    `insert into users (nickname, nickname_normalized, cash, is_house, is_bot)
     values ('HumanTwo', 'humantwo', 10, false, false)
     returning id`,
  );
  await executeTrade({
    userId: Number(human[0].id),
    playerId: "testkid",
    side: "buy",
    shares: 0.05,
  });
  const volumeAfterHuman = await sql(
    "select current_price, traded_volume_7d from players where id = 'testkid'",
  );
  assert.equal(Number(volumeAfterHuman[0].current_price), 20);
  assert.ok(Number(volumeAfterHuman[0].traded_volume_7d) > Number(priceAfter[0].traded_volume_7d));

  process.env.BOTS_ENABLED = "false";
  const disabled = await runBotTradingRound("test-disabled");
  assert.equal(disabled.filled, 0);
  process.env.BOTS_ENABLED = "true";

  const resetAt = await sql("select value from game_meta where key = 'play_money_reset_at'");
  const resetDate = String(resetAt[0]?.value ?? new Date().toISOString()).slice(0, 10);
  const nextDate = new Date(`${resetDate}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const dayAfter = nextDate.toISOString().slice(0, 10);
  await sql(
    `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
     values
       ('testkid', $1::date, 20.0000, 0, '{}'::jsonb, 'daily'),
       ('testkid', $2::date, 22.0000, 10, '{}'::jsonb, 'daily')
     on conflict (player_id, price_date) do nothing`,
    [resetDate, dayAfter],
  );

  const index = await rebuildIndexHistory();
  assert.ok(index.series.length >= 2);
  assert.equal(index.series[0].level, 100);
  const day1 = await sql(
    "select player_id, price from price_history where price_date = $1::date",
    [resetDate],
  );
  const day2Prices = await sql(
    "select player_id, price from price_history where price_date = $1::date",
    [dayAfter],
  );
  const expected = chainEqualWeight(
    100,
    new Map(day1.map((row) => [row.player_id, Number(row.price)])),
    new Map(day2Prices.map((row) => [row.player_id, Number(row.price)])),
  );
  const day2 = index.series.find((point) => point.date === dayAfter);
  assert.ok(day2);
  assert.equal(Number(day2.level.toFixed(4)), Number(expected.level.toFixed(4)));
});
