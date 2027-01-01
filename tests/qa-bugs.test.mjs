import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { tradingReturn } = await import("../src/lib/trading-return.ts");
const { pickAvailabilitySource } = await import("../src/lib/availability-source.ts");
const { evaluateAchievements } = await import("../src/lib/achievements.ts");
const { createFriendLeague, joinFriendLeague } = await import("../src/lib/friend-leagues.ts");
const { createDuel } = await import("../src/lib/duels.ts");
const { creditBonus } = await import("../src/lib/cash-ledger.ts");
const { getPortfolio } = await import("../src/lib/portfolio.ts");
const { sql } = await import("../src/lib/db.ts");
const { STARTING_CASH } = await import("../src/lib/format.ts");
const { readRecommendationBoard } = await import("../src/lib/recommendations.ts");

async function insertHuman(nickname) {
  const rows = await sql(
    `insert into users (nickname, nickname_normalized, display_name, display_name_normalized, cash, is_house, is_bot, is_guest, portfolio_value)
     values ($1, $2, $1, $2, $3, false, false, true, $3)
     returning id`,
    [nickname, nickname.toLowerCase(), STARTING_CASH],
  );
  return Number(rows[0].id);
}

test("trading return ignores bonus cash", () => {
  const withBonus = tradingReturn({ cash: 10.1, holdingsValue: 0, bonusNet: 0.1 });
  assert.equal(withBonus.pnl, 0);
  assert.equal(withBonus.pnlPct, 0);
  const traded = tradingReturn({ cash: 8, holdingsValue: 3, bonusNet: 0.1 });
  assert.equal(traded.competitionValue, 10.9);
  assert.ok(traded.pnl > 0);
});

test("portfolio P&L excludes daily scout bonus cash", async () => {
  const userId = await insertHuman("BonusReturn");
  await creditBonus({ userId, amount: 0.1, note: "daily scout" });
  const portfolio = await getPortfolio(userId);
  assert.ok(portfolio);
  assert.equal(portfolio.cash, STARTING_CASH + 0.1);
  assert.equal(portfolio.bonusNet, 0.1);
  assert.equal(portfolio.pnl, 0);
  assert.equal(portfolio.pnlPct, 0);
});

test("creating a duel does not unlock Duel accepted", async () => {
  const userId = await insertHuman("DuelOnlyCreate");
  await createDuel(userId, new Date("2027-01-20T10:00:00Z"));
  const cabinet = await evaluateAchievements(userId);
  assert.equal(cabinet.items.find((item) => item.id === "create_duel")?.unlocked, true);
  assert.equal(cabinet.items.find((item) => item.id === "join_duel")?.unlocked, false);
});

test("creating a league unlocks founder but not Friend league", async () => {
  const owner = await insertHuman("LeagueOwner");
  const guest = await insertHuman("LeagueGuest");
  const league = await createFriendLeague(owner, "QA League");
  const ownerCabinet = await evaluateAchievements(owner);
  assert.equal(ownerCabinet.items.find((item) => item.id === "create_league")?.unlocked, true);
  assert.equal(ownerCabinet.items.find((item) => item.id === "join_league")?.unlocked, false);
  await joinFriendLeague(guest, league.inviteCode);
  const guestCabinet = await evaluateAchievements(guest);
  assert.equal(guestCabinet.items.find((item) => item.id === "join_league")?.unlocked, true);
});

test("human top 10 stays locked until 50 humans are ranked", async () => {
  const userId = await insertHuman("TopCheap");
  await sql(
    `insert into trader_standings (
       user_id, nickname, display_name, is_bot, created_at, total_value, bonus_net, competition_value, pnl, pnl_pct,
       rank_value, rank_return, human_rank_value, human_rank_return
     ) values ($1, 'TopCheap', 'TopCheap', false, now(), 10, 0, 10, 0, 0, 1, 1, 1, 1)`,
    [userId],
  );
  const cabinet = await evaluateAchievements(userId);
  assert.equal(cabinet.items.find((item) => item.id === "human_top_10")?.unlocked, false);
});

test("availability prefers the most recent dated source", () => {
  const newerNews = pickAvailabilitySource({
    injured: true,
    injuryReason: "Hamstring",
    injuryDate: "2026-12-20",
    news: [{ headline: "Club says he is in training", publishedAt: "2026-12-28T10:00:00Z", url: "https://example.com/a" }],
  });
  assert.equal(newerNews?.kind, "news");
  assert.equal(newerNews?.date, "2026-12-28");

  const newerInjury = pickAvailabilitySource({
    injured: true,
    injuryReason: "Hamstring",
    injuryDate: "2027-01-02",
    news: [{ headline: "Older preview", publishedAt: "2026-12-01T10:00:00Z", url: "https://example.com/b" }],
  });
  assert.equal(newerInjury?.kind, "injury");
  assert.equal(newerInjury?.date, "2027-01-02");
});

test("recommendations hide players the user already owns", async () => {
  const userId = await insertHuman("OwnsStar");
  await sql(
    `insert into players (
      id, name, short_name, initials, age, nationality, flag,
      position, position_group, club, club_short, club_color, league_id, league,
      active, is_legacy_48, price_valued, rebase_pending, current_price, prev_price, search_text, model_value,
      change_pct
    ) values (
      'ownedstar', 'ownedstar', 'ownedstar', 'OS', 24, 'Spain', '',
      'FW', 'FW', 'Test FC', 'TST', '#333333', 39, 'Premier League',
      true, false, true, false, 12.5, 12.5, 'ownedstar', 12.5,
      0
    ) on conflict (id) do nothing`,
  );
  await sql(
    `insert into recommendation_rows (section, rank, player_id, reason, as_of)
     values ('risers', 97, 'ownedstar', 'Owned already', '2026-12-31')
     on conflict do nothing`,
  );
  await sql(
    `insert into holdings (user_id, player_id, shares, avg_cost)
     values ($1, 'ownedstar', 0.1, 12.5)`,
    [userId],
  );
  const board = await readRecommendationBoard(userId);
  assert.equal(board.risers.some((card) => card.playerId === "ownedstar"), false);
});
