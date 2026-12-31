import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { executeTrade, TradeError } = await import("../src/lib/trade.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");
const { chooseBotTrade } = await import("../src/lib/bot-strategy.ts");
const { setUserFormation } = await import("../src/lib/lineup-store.ts");
const {
  assignLineup,
  buyExceedsCap,
  canAddPlayer,
  capBlockMessage,
  FORMATION_SLOTS,
  lineupFits,
  maxBuyCoinsUnderCap,
  openSlotFor,
} = await import("../src/lib/lineup.ts");

async function insertPlayer(id, price, positionGroup) {
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value
    ) values (
      $1, $2, $2, 'TP', 24, 'Spain', '',
      $4, $4, 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, $3, $3, $2, $3
    )
    on conflict (id) do nothing`,
    [id, id, price, positionGroup],
  );
}

async function insertHuman(nickname, cash = STARTING_CASH) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, cash, is_house, is_bot, is_guest)
     values ($1, $2, $3, false, false, true)
     returning id, cash, formation`,
    [nickname, nickname.toLowerCase(), cash],
  );
  return {
    id: Number(rows[0].id),
    cash: Number(rows[0].cash),
    formation: rows[0].formation,
  };
}

test("formations expose 11 starting slots plus a 4-player bench", () => {
  assert.deepEqual(FORMATION_SLOTS["4-3-3"], { GK: 1, DF: 4, MF: 3, FW: 3 });
  assert.deepEqual(FORMATION_SLOTS["4-4-2"], { GK: 1, DF: 4, MF: 4, FW: 2 });
  assert.deepEqual(FORMATION_SLOTS["3-5-2"], { GK: 1, DF: 3, MF: 5, FW: 2 });
  const empty = assignLineup([], "4-3-3");
  assert.equal(empty.starters.length, 11);
  assert.equal(empty.bench.length, 4);
  assert.equal(empty.starters.filter((slot) => slot.holding == null).length, 11);
});

test("overflow of a position sits on the bench until the bench is full", () => {
  const holdings = [
    { playerId: "fw1", positionGroup: "FW", value: 4 },
    { playerId: "fw2", positionGroup: "FW", value: 3 },
    { playerId: "fw3", positionGroup: "FW", value: 2 },
    { playerId: "fw4", positionGroup: "FW", value: 1 },
  ];
  const lineup = assignLineup(holdings, "4-3-3");
  assert.equal(lineup.starters.filter((slot) => slot.positionGroup === "FW" && slot.holding).length, 3);
  assert.equal(lineup.bench[0]?.holding?.playerId, "fw4");
  assert.equal(openSlotFor(holdings, "4-3-3", "FW"), "bench");
  assert.equal(canAddPlayer(holdings, "4-3-3", "fw5", "FW").ok, true);
});

test("a 20% cap uses current portfolio value and reports the max add", () => {
  assert.equal(maxBuyCoinsUnderCap({ cash: 10, totalValue: 10, currentPlayerValue: 0 }), 2);
  assert.equal(
    buyExceedsCap({ totalValue: 10, currentPlayerValue: 0, buyTotal: 2.000001 }),
    true,
  );
  assert.equal(
    buyExceedsCap({ totalValue: 10, currentPlayerValue: 1.5, buyTotal: 0.5 }),
    false,
  );
  assert.match(capBlockMessage("Yamal", 0.4), /at most/);
});

test("buys respect slots, the 15-player cap, and the 20% portfolio cap", async () => {
  const user = await insertHuman("LineupOne");
  assert.equal(user.formation, "4-3-3");

  await insertPlayer("capstar", 10, "FW");
  await assert.rejects(
    () =>
      executeTrade({
        userId: user.id,
        playerId: "capstar",
        side: "buy",
        shares: 0.21,
      }),
    (error) =>
      error instanceof TradeError &&
      /20% of your portfolio/.test(error.message) &&
      /at most/.test(error.message),
  );

  const ok = await executeTrade({
    userId: user.id,
    playerId: "capstar",
    side: "buy",
    shares: 0.2,
  });
  assert.equal(ok.sharesOwned, 0.2);

  for (let i = 1; i <= 6; i += 1) {
    await insertPlayer(`fw${i}`, 1, "FW");
    await executeTrade({
      userId: user.id,
      playerId: `fw${i}`,
      side: "buy",
      shares: 0.01,
    });
  }
  await insertPlayer("fw7", 1, "FW");
  await assert.rejects(
    () =>
      executeTrade({
        userId: user.id,
        playerId: "fw7",
        side: "buy",
        shares: 0.01,
      }),
    (error) => error instanceof TradeError && /No open FWD slot/.test(error.message),
  );

  await insertPlayer("gk1", 1, "GK");
  const keeper = await executeTrade({
    userId: user.id,
    playerId: "gk1",
    side: "buy",
    shares: 0.01,
  });
  assert.equal(keeper.sharesOwned, 0.01);
});

test("switching to 3-5-2 moves an extra defender to the bench when space exists", async () => {
  const user = await insertHuman("LineupTwo");
  for (let i = 1; i <= 4; i += 1) {
    await insertPlayer(`df${i}`, 1, "DF");
    await executeTrade({
      userId: user.id,
      playerId: `df${i}`,
      side: "buy",
      shares: 0.05,
    });
  }
  const switched = await setUserFormation(user.id, "3-5-2");
  assert.equal(switched, "3-5-2");
  const holdings = await sql(
    `select h.player_id as "playerId", p.position_group as "positionGroup",
            (h.shares * p.current_price) as value
     from holdings h join players p on p.id = h.player_id
     where h.user_id = $1`,
    [user.id],
  );
  assert.equal(lineupFits(holdings.map((row) => ({
    playerId: row.playerId,
    positionGroup: row.positionGroup,
    value: Number(row.value),
  })), "3-5-2"), true);
});

test("bot strategy skips players that cannot fill a slot and stays inside the 20% cap", () => {
  const params = {
    persona: "value",
    dailyTradeLimit: 1,
    cashReservePct: 0.1,
    maxHoldings: 8,
    buyBudgetPct: 0.2,
    minPrice: 1,
    maxPrice: 200,
    ageMax: null,
    minRating: null,
    leagueId: null,
    sellGainPct: 50,
  };
  const market = [
    {
      id: "fwA",
      price: 10,
      age: 24,
      leagueId: 39,
      changePct: 0,
      weekChangePct: 0,
      rating: 7,
      modelValue: 20,
      active: true,
      valued: true,
      positionGroup: "FW",
    },
    {
      id: "gkA",
      price: 10,
      age: 24,
      leagueId: 39,
      changePct: 0,
      weekChangePct: 0,
      rating: 7,
      modelValue: 18,
      active: true,
      valued: true,
      positionGroup: "GK",
    },
  ];
  const stuffed = Array.from({ length: 7 }, (_, index) => ({
    playerId: `held${index}`,
    shares: 0.01,
    avgCost: 10,
    price: 10,
    positionGroup: "FW",
  }));
  const pick = chooseBotTrade({
    cash: 8,
    params,
    holdings: stuffed,
    market,
    formation: "4-3-3",
  });
  assert.equal(pick?.playerId, "gkA");
  assert.equal(pick?.side, "buy");

  const capped = chooseBotTrade({
    cash: 10,
    params,
    holdings: [],
    market,
    formation: "4-3-3",
  });
  assert.ok(capped);
  assert.ok((capped?.shares ?? 0) * 10 <= 2 + 1e-9);
});
