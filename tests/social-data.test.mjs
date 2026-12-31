import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
process.env.SITE_URL = "https://exchangexi.com";
delete process.env.DATABASE_URL;

const { sql } = await import("../src/lib/db.ts");
const { loadSocialFacts, loadCardSparkline } = await import("../src/lib/social/data.ts");
const { renderCandidatesFromFacts } = await import("../src/lib/social/templates.ts");
const { sparklineDataUri } = await import("../src/lib/social/media.ts");
const { tweetCopyIssues } = await import("../src/lib/social/tweet.ts");

const now = new Date("2026-12-31T18:00:00Z");

test("social queries use live prices, bot activity and recent finished fixtures", async () => {
  for (let i = 0; i < 8; i++) {
    const id = "s" + i;
    const up = i < 4;
    const price = up ? 10.6 : 9.4;
    await sql(
      "insert into players (id, api_player_id, name, short_name, initials, position, position_group, club, club_short, club_color, league_id, league, active, current_price, prev_price, price_valued, search_text, change_pct, target_price, photo_url) values ($1,$2,$3,$3,'S','ST','FW','Club','CL','#123456',39,'Premier League',true,$4,10,true,$3,$5,$6,$7)",
      [id, 9000 + i, "Player " + i, price, up ? 6 : -6, i === 3 ? 20 : 11, i === 0 ? null : "https://example.com/" + i + ".png"],
    );
    await sql("insert into price_reconstruction (player_id, price_date, price, change_pct) values ($1,'2026-12-01',1,0),($1,'2026-12-29',2,0)", [id]);
    await sql("insert into price_history (player_id,price_date,price,change_pct,factors,origin) values ($1,'2026-12-30',10,0,'{}','reset'),($1,'2026-12-31',$2,$3,'{}','daily')", [id, price, up ? 6 : -6]);
  }
  await sql("update players set rebase_pending=false");
  // A huge but invalid gain must not win.
  await sql("update price_history set price=100 where player_id='s0' and price_date='2026-12-31'");

  const bots = await sql("select id from users where is_bot=true order by id limit 1");
  let bot = bots[0]?.id;
  if (!bot) {
    bot = (await sql("insert into users (nickname,nickname_normalized,is_bot,display_name,display_name_normalized) values ('testbot','testbot',true,'testbot','testbot') returning id"))[0].id;
  }
  await sql("delete from holdings");
  await sql("delete from trades");
  await sql("insert into holdings (user_id,player_id,shares,avg_cost) values ($1,'s0',1,10),($1,'s1',1,10)", [bot]);
  await sql("insert into trades (user_id,player_id,side,shares,price,total,created_at) values ($1,'s1','buy',1,10,10,'2026-12-31T10:00:00Z')", [bot]);

  await sql("insert into fixtures (api_fixture_id,league_id,league_name,kickoff_at,match_date,status,home_team_id,home_team_name,away_team_id,away_team_name,home_goals,away_goals) values (1,39,'Premier League','2026-12-31T10:00:00Z','2026-12-31','FT',1,'Home',2,'Away',2,1),(2,39,'Premier League','2026-12-28T10:00:00Z','2026-12-28','FT',1,'Home',2,'Away',0,0)");
  await sql("insert into player_match_stats (api_fixture_id,api_player_id,player_id,api_team_id,match_date,league_id,opponent_name,fixture_label,minutes,rating,goals,assists,played) values (1,9001,null,1,'2026-12-31',39,'Away','Home vs Away',90,8.2,2,0,true),(2,9002,'s2',1,'2026-12-28',39,'Away','Home vs Away',90,9,0,0,true)");

  const season = (await sql("insert into seasons (kind,period_key,starts_at,ends_at) values ('weekly','2026-W53','2026-12-27T22:00:00Z','2027-01-03T22:00:00Z') returning id"))[0].id;
  await sql("insert into season_entries (season_id,user_id,start_value,live_value,live_return_pct) values ($1,$2,10,20,100)", [season, bot]);

  let facts = await loadSocialFacts("2026-12-31", now);
  for (const [key, value] of Object.entries(facts.diagnostics ?? {})) {
    assert.doesNotMatch(value, /query failed/, key + ": " + value);
  }
  assert.equal(facts.marketStat.tradesToday, 1);
  assert.equal(facts.marketStat.botTrades, 1);
  assert.equal(facts.milestone.playerId, "s1", "prefer the holder with a photo");
  assert.equal(facts.milestone.botHolders, 1);
  assert.equal(facts.leaderboard, null);
  assert.match(facts.diagnostics.weekly_leaderboard, /0 human trader/);
  assert.equal(facts.postMatch.length, 1);
  assert.equal(facts.postMatch[0].playerId, "s1");
  assert.equal(facts.postMatch[0].changePct, 6);
  assert.equal(facts.bought.playerId, "s1");
  assert.equal(facts.bought.fromDate, "2026-12-30");
  assert.equal(facts.bought.includesReconstruction, false);
  assert.equal(facts.movers.risers[0].playerId, "s3", "ties are ranked by model-target gap");

  const rendered = renderCandidatesFromFacts(facts);
  for (const item of rendered) assert.deepEqual(tweetCopyIssues(item.text), [], item.template_id + ": " + item.text);
  assert.match(rendered.find((x) => x.template_id === "daily_movers").text, /hit the daily max \+6%/);
  assert.match(rendered.find((x) => x.template_id === "market_stat").text, /bots/);

  for (let i = 0; i < 3; i++) {
    const name = "human" + i;
    const id = (await sql("insert into users (nickname,nickname_normalized,display_name,display_name_normalized) values ($1,$1,$1,$1) returning id", [name]))[0].id;
    await sql("insert into season_entries (season_id,user_id,start_value,live_value,live_return_pct) values ($1,$2,10,11,$3)", [season, id, i + 1]);
    await sql("insert into trades (user_id,player_id,side,shares,price,total,created_at) values ($1,'s2','buy',1,10,10,'2026-12-31T11:00:00Z')", [id]);
  }
  facts = await loadSocialFacts("2026-12-31", now);
  assert.deepEqual(facts.leaderboard.rows.map((r) => r.nickname), ["human2", "human1", "human0"]);

  const historical = await loadSocialFacts("2026-12-30", now);
  for (const [key, value] of Object.entries(historical.diagnostics ?? {})) {
    assert.doesNotMatch(value, /query failed/, key + ": " + value);
  }
  assert.equal(historical.bought, null);

  assert.deepEqual(await loadCardSparkline("s1", "2026-12-31"), [1, 2, 10, 10.6]);
  assert.deepEqual(await loadCardSparkline("s1", "2027-02-10"), []);
});

test("sparkline hides changes below 1 percent", () => {
  assert.equal(sparklineDataUri([100, 100.5, 100.2], "#3dd68c"), null);
  assert.ok(sparklineDataUri([100, 102, 101], "#3dd68c"));
});
