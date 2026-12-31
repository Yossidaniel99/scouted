import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { MODEL_META, evaluatePlayerDaily, stepDailyPrice, usesLegacyDailyMove } = await import("../src/lib/valuation.ts");
const { reconstructDailySeries } = await import("../src/lib/price-reconstruction.ts");
const { renderDailyMovers } = await import("../src/lib/social/templates.ts");
const { tweetCopyIssues } = await import("../src/lib/social/tweet.ts");

test("daily price closes the configured fraction of the gap in both directions", () => {
  assert.equal(MODEL_META.dailyGapFraction, 0.3);
  for (const target of [104, 110, 90, 115]) {
    const next = stepDailyPrice(100, target);
    assert.equal(next.dailyPrice, Math.round((100 + (target - 100) * 0.3) * 100) / 100);
    assert.equal(next.capped, false);
  }
  assert.equal(stepDailyPrice(100, 110).dailyPrice, 103);
  assert.equal(stepDailyPrice(100, 90).dailyPrice, 97);
});

test("extreme moves remain capped, rounded inward, and floored", () => {
  assert.deepEqual(
    [stepDailyPrice(100, 200).dailyPrice, stepDailyPrice(100, 200).capped],
    [106, true],
  );
  assert.deepEqual(
    [stepDailyPrice(100, 20).dailyPrice, stepDailyPrice(100, 20).capped],
    [94, true],
  );
  assert.equal(stepDailyPrice(100, 120).dailyPrice, 106);
  assert.equal(stepDailyPrice(1.09, 2.21).dailyPrice, 1.15);
  assert.equal(stepDailyPrice(0.5, 0).dailyPrice, 0.5);
  assert.equal(stepDailyPrice(0.51, 0).dailyPrice, 0.5);
  for (let cents = 50; cents <= 500; cents += 1) {
    const prev = cents / 100;
    for (const target of [0, 0.5, prev * 0.8, prev * 0.99, prev * 1.01, prev * 1.2, prev * 5]) {
      const next = stepDailyPrice(prev, target).dailyPrice;
      assert.ok(next >= 0.5);
      assert.ok(next <= prev * 1.06 + 1e-9, prev + " -> " + next);
      assert.ok(next >= prev * 0.94 - 1e-9, prev + " -> " + next);
    }
  }
});

test("tiny gaps snap to target and prices converge without getting stuck", () => {
  assert.equal(stepDailyPrice(100, 100.29).dailyPrice, 100.29);
  assert.equal(stepDailyPrice(100, 99.71).dailyPrice, 99.71);
  assert.equal(stepDailyPrice(100, 100.4).dailyPrice, 100.12);
  assert.equal(stepDailyPrice(100, 100).changePct, 0);
  assert.equal(stepDailyPrice(1, 1.01).dailyPrice, 1.01);

  for (const [start, target] of [[18, 49.4], [80, 5], [0.5, 0.52], [0.52, 0.5], [1.59, 15.6], [3, 2.98]]) {
    let price = start;
    for (let day = 0; day < 200 && price !== target; day += 1) {
      const next = stepDailyPrice(price, target).dailyPrice;
      if (target > start) assert.ok(next > price && next <= target, price + " -> " + next);
      else assert.ok(next < price && next >= target, price + " -> " + next);
      price = next;
    }
    assert.equal(price, target, start + " never reached " + target);
  }
});

const modelInput = {
  age: 25, positionGroup: "FW", leagueId: 39, standingRank: 2, leagueTeamCount: 20,
  teamPlayed: 20, teamPoints: 36, seasonMinutes: 1400, seasonRating: 7.2,
  seasonGoals: 12, seasonAssists: 5, recentAvgRating: 7.2, recentGamesCount: 5,
};
const recentForm = { gamesPlayed: 5, avgRating: 7.2, totalMinutes: 430, goals: 4, assists: 1, yellowCards: 0, redCards: 0 };

test("live valuation switches on the new day and preserves previously published old-rule days", () => {
  const base = { modelInput, recentForm, newsItems: [], prevPrice: 180 };
  const before = evaluatePlayerDaily({ ...base, asOfDate: "2026-12-31" });
  const after = evaluatePlayerDaily({ ...base, asOfDate: "2027-01-01" });
  assert.equal(before.dailyPrice, stepDailyPrice(180, before.targetPrice, { legacy: true }).dailyPrice);
  assert.equal(before.dailyGapFraction, undefined);
  assert.equal(after.dailyPrice, stepDailyPrice(180, after.targetPrice).dailyPrice);
  assert.equal(after.dailyGapFraction, MODEL_META.dailyGapFraction);

  assert.equal(usesLegacyDailyMove("2026-12-31"), true);
  assert.equal(usesLegacyDailyMove("2027-01-01"), false);
  assert.equal(usesLegacyDailyMove("2027-01-01", before, true), true);
  assert.equal(usesLegacyDailyMove("2027-01-01", after, true), false);
  assert.equal(usesLegacyDailyMove("2027-01-01", null, true), true);
});

test("pre-launch reconstruction keeps the original daily rule even for later dates", () => {
  const days = [1, 2, 3, 4].map((d) => ({
    date: "2027-01-0" + d,
    modelInput: d === 1 ? modelInput : { ...modelInput, seasonGoals: 0, seasonRating: 5.5, age: 37 },
    recentForm,
    newsItems: [],
  }));
  const result = reconstructDailySeries({ days });
  let prev = null;
  for (let i = 0; i < days.length; i += 1) {
    const expected = evaluatePlayerDaily({ ...days[i], prevPrice: prev, asOfDate: days[i].date, legacyDailyMove: true });
    assert.equal(result.points[i].price, expected.dailyPrice);
    if (prev != null) {
      assert.equal(result.points[i].price, stepDailyPrice(prev, result.points[i].targetPrice, { legacy: true }).dailyPrice);
    }
    prev = result.points[i].price;
  }
});

function mover(name, changePct, capped = false) {
  return {
    playerId: name.toLowerCase(), name, shortName: name, changePct, price: 10,
    priceDate: "2027-01-01", atDailyCap: capped, dailyCapPct: 6, capCount: capped ? 1 : 0,
  };
}

test("daily movers posts read well with no capped players or only one capped player", () => {
  const none = renderDailyMovers("2027-01-01", "2027-01-01", {
    risers: [mover("Alpha", 4.2), mover("Beta", 2.1), mover("Gamma", 0.8)],
    fallers: [mover("Delta", -3.7), mover("Epsilon", -1.6), mover("Zeta", -0.7)],
  });
  assert.ok(none);
  assert.doesNotMatch(none.text, /daily max|daily limit|Ties ranked/i);
  for (const value of ["Alpha +4.2%", "Beta +2.1%", "Gamma +0.8%", "Delta −3.7%", "Zeta −0.7%"]) {
    assert.ok(none.text.includes(value), none.text);
  }
  assert.deepEqual(tweetCopyIssues(none.text), []);

  const mixed = renderDailyMovers("2027-01-01", "2027-01-01", {
    risers: [mover("Alpha", 6), mover("Beta", 2.1), mover("Gamma", 0.8)].map((r, i) => i === 0 ? mover("Alpha", 6, true) : r),
    fallers: [mover("Delta", -3.7), mover("Epsilon", -1.6), mover("Zeta", -0.7)],
  });
  assert.ok(mixed);
  assert.match(mixed.text, /1 football player hit|1 player hit|1 hit the daily max/);
  assert.match(mixed.text, /▲ Daily max \+6%: Alpha · Beta \+2.1% · Gamma \+0.8%/);
  assert.match(mixed.text, /▼ Delta −3.7% · Epsilon −1.6% · Zeta −0.7%/);
  assert.doesNotMatch(mixed.text, /Daily max −6%|daily max −6%/);
});

test("live simulation reads valued players and compares both rules without changing prices", async () => {
  const { sql } = await import("../src/lib/db.ts");
  const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
  await publishDailyValuations("2026-12-31");
  const before = await sql("select id, current_price, change_pct from players order by id");
  assert.ok(before.length > 0);
  const { simulateNextDailyMoves } = await import("../src/lib/price-move-simulation.ts");
  const result = await simulateNextDailyMoves();
  assert.ok(result.newRule.count > 0);
  assert.equal(result.newRule.count, result.oldRule.count);
  assert.ok(result.newRule.capped <= result.oldRule.capped);
  const after = await sql("select id, current_price, change_pct from players order by id");
  assert.deepEqual(after, before);

  const oldHistory = await sql("select player_id, price, change_pct from price_history where price_date = '2026-12-31' order by player_id");
  await publishDailyValuations("2026-12-31");
  assert.deepEqual(await sql("select player_id, price, change_pct from price_history where price_date = '2026-12-31' order by player_id"), oldHistory);

  await publishDailyValuations("2027-01-01");
  const next = await sql("select player_id, price, factors from price_history where price_date = '2027-01-01' order by player_id");
  assert.ok(next.length > 0);
  for (const row of next) {
    const factors = typeof row.factors === "string" ? JSON.parse(row.factors) : row.factors;
    assert.equal(factors.dailyGapFraction, MODEL_META.dailyGapFraction);
  }
  await publishDailyValuations("2027-01-01");
  const rerun = await sql("select player_id, price from price_history where price_date = '2027-01-01' order by player_id");
  assert.deepEqual(rerun.map((r) => [r.player_id, Number(r.price)]), next.map((r) => [r.player_id, Number(r.price)]));
  assert.deepEqual(await sql("select player_id, price, change_pct from price_history where price_date = '2026-12-31' order by player_id"), oldHistory);
});
