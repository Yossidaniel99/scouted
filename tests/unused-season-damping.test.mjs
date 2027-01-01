import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
delete process.env.API_FOOTBALL_KEY;

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const {
  countMissedMatches,
  dampUnusedValue,
  isInjuryReason,
  kFromNonInjuryMissed,
  unusedSeasonFloor,
} = await import("../src/lib/unused-season-damping.ts");
const { evaluatePlayerDaily, stepDailyPrice } = await import("../src/lib/valuation.ts");

test("damping formula moves toward the floor and leaves values at or below it", () => {
  assert.equal(dampUnusedValue(28.56, 3.43, 12), 12.67);
  assert.equal(dampUnusedValue(8.14, 1.73, 11), 4.29);
  assert.equal(dampUnusedValue(3, 3.43, 12), 3);
  assert.equal(dampUnusedValue(28.56, 3.43, 0), 28.56);
  assert.equal(kFromNonInjuryMissed(6), 0);
  assert.equal(kFromNonInjuryMissed(18), 12);
  assert.equal(unusedSeasonFloor({ modelValue: 20, careerEstimate: 3.43, leagueId: 39 }), 3.43);
  assert.equal(unusedSeasonFloor({ modelValue: 20, careerEstimate: null, leagueId: 39 }), 10);
  assert.equal(unusedSeasonFloor({ modelValue: 2, careerEstimate: null, leagueId: 144 }), 1);
  assert.equal(isInjuryReason("Ankle Injury"), true);
  assert.equal(isInjuryReason("Illness"), true);
  assert.equal(isInjuryReason("Red Card"), false);
  assert.equal(isInjuryReason("Inactive"), false);
  assert.equal(isInjuryReason("Coach's decision"), false);
});

test("injury fixtures do not count as missed, and the first six non-injury misses are free", () => {
  const fixtures = Array.from({ length: 18 }, (_, i) => ({
    fixtureId: 100 + i,
    date: "2026-08-" + String(i + 1).padStart(2, "0"),
  }));
  const none = countMissedMatches({
    teamFixtures: fixtures,
    playedFixtureIds: new Set(),
    injuryEvents: [],
    sidelined: [],
    currentlyInjured: false,
    currentInjuryDate: null,
  });
  assert.equal(none.nonInjuryMissed, 18);
  assert.equal(kFromNonInjuryMissed(none.nonInjuryMissed), 12);

  const injured = countMissedMatches({
    teamFixtures: fixtures,
    playedFixtureIds: new Set(),
    injuryEvents: fixtures.slice(0, 17).map((f) => ({ fixtureId: f.fixtureId, date: f.date, reason: "Ankle Injury" })),
    sidelined: [],
    currentlyInjured: true,
    currentInjuryDate: "2026-08-01",
  });
  assert.equal(injured.injuryMissed, 18);
  assert.equal(injured.nonInjuryMissed, 0);
  assert.equal(kFromNonInjuryMissed(injured.nonInjuryMissed), 0);

  const returned = countMissedMatches({
    teamFixtures: fixtures,
    playedFixtureIds: new Set(),
    injuryEvents: fixtures.slice(0, 8).map((f) => ({ fixtureId: f.fixtureId, date: f.date, reason: "Hamstring Injury" })),
    sidelined: [],
    currentlyInjured: false,
    currentInjuryDate: null,
  });
  assert.equal(returned.injuryMissed, 8);
  assert.equal(returned.nonInjuryMissed, 10);
  assert.equal(kFromNonInjuryMissed(returned.nonInjuryMissed), 4);

  const suspended = countMissedMatches({
    teamFixtures: fixtures.slice(0, 3),
    playedFixtureIds: new Set(),
    injuryEvents: [{ fixtureId: 100, date: "2026-08-01", reason: "Red Card" }],
    sidelined: [],
    currentlyInjured: false,
    currentInjuryDate: null,
  });
  assert.equal(suspended.injuryMissed, 0);
  assert.equal(suspended.nonInjuryMissed, 3);
});

test("damped value changes the target but the daily price still steps by the normal rule", () => {
  const base = {
    modelInput: {
      age: 28,
      positionGroup: "GK",
      leagueId: 39,
      standingRank: 10,
      leagueTeamCount: 20,
      teamPlayed: 18,
      teamPoints: 20,
      seasonMinutes: 0,
      seasonRating: null,
      seasonGoals: 0,
      seasonAssists: 0,
      recentAvgRating: null,
      recentGamesCount: 0,
      recentMinutes: 0,
    },
    recentForm: { gamesPlayed: 0, avgRating: null, totalMinutes: 0, goals: 0, assists: 0, yellowCards: 0, redCards: 0 },
    newsItems: [],
    prevPrice: 28.56,
    asOfDate: "2027-01-02",
  };
  const undamped = evaluatePlayerDaily(base);
  const lower = Math.round(undamped.modelValue * 0.6 * 100) / 100;
  const damped = evaluatePlayerDaily({ ...base, dampedModelValue: lower });
  assert.ok(damped.modelValue < undamped.modelValue);
  assert.equal(damped.modelValue, lower);
  const stepped = stepDailyPrice(28.56, damped.targetPrice);
  assert.equal(damped.dailyPrice, stepped.dailyPrice);
  assert.ok(damped.dailyPrice < 28.56);
  assert.ok(damped.dailyPrice > damped.targetPrice);
});

async function addTeamFixtures(team, league, count, startDay) {
  for (let i = 0; i < count; i++) {
    const day = String(startDay + i).padStart(2, "0");
    const month = startDay + i > 30 ? "09" : "08";
    const dom = startDay + i > 30 ? String(startDay + i - 30).padStart(2, "0") : day;
    await sql(
      "insert into fixtures (api_fixture_id, league_id, league_name, season, match_date, status, home_team_id, home_team_name, away_team_id, away_team_name) values ($1,$2,'League',2026,$3::date,'FT',$4,'Club',1,'Other') on conflict do nothing",
      [800000 + team * 100 + i, league, "2026-" + month + "-" + dom, team],
    );
  }
}

test("live valuation damps unused players, exempts injury misses, and leaves starters unchanged", async () => {
  await publishDailyValuations("2027-01-01");
  const players = await sql(
    "select id, api_player_id from players where api_player_id is not null and merged_into is null and active = true order by id limit 4",
  );
  assert.equal(players.length, 4);
  const [unused, injured, returned, starter] = players;

  await sql(
    "insert into teams (api_team_id, name, short_name, color, league_id, league_name, standing_rank, points, played) values (930001,'Damp Club','DMP','#111111',39,'Premier League',10,20,18) on conflict (api_team_id) do nothing",
  );
  await addTeamFixtures(930001, 39, 18, 1);

  for (const p of [unused, injured, returned]) {
    await sql(
      "update players set api_team_id=930001, league_id=39, league='Premier League', season_minutes=0, season_appearances=0, injured=false, injury_date=null, age=28 where id=$1",
      [p.id],
    );
    await sql(
      "insert into player_career_values (player_id, as_of, season, model_value, method) values ($1,'2026-12-31',2026,0.5,'test') on conflict (player_id, as_of) do update set model_value=0.5",
      [p.id],
    );
  }
  await sql(
    "update players set api_team_id=930001, league_id=39, season_minutes=1400, season_appearances=16, injured=false where id=$1",
    [starter.id],
  );

  await sql("update players set injured=true, injury_date='2026-08-01' where id=$1", [injured.id]);
  for (let i = 0; i < 17; i++) {
    const fixture = 800000 + 930001 * 100 + i;
    await sql(
      "insert into player_injury_events (api_player_id, league_id, injury_date, fixture_id, reason, injury_type) select $1, 39, match_date, api_fixture_id, 'Ankle Injury', 'Missing Fixture' from fixtures where api_fixture_id=$2 on conflict do nothing",
      [injured.api_player_id, fixture],
    );
  }
  for (let i = 0; i < 8; i++) {
    const fixture = 800000 + 930001 * 100 + i;
    await sql(
      "insert into player_injury_events (api_player_id, league_id, injury_date, fixture_id, reason, injury_type) select $1, 39, match_date, api_fixture_id, 'Hamstring Injury', 'Missing Fixture' from fixtures where api_fixture_id=$2 on conflict do nothing",
      [returned.api_player_id, fixture],
    );
  }

  await publishDailyValuations("2027-01-01");
  const rows = await sql(
    "select id, model_value, target_price, current_price, price_factors from players where id = any($1::text[])",
    [[unused.id, injured.id, returned.id, starter.id]],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const factors = (id) => {
    const f = byId.get(id).price_factors;
    return typeof f === "string" ? JSON.parse(f) : f;
  };

  const unusedFactors = factors(unused.id);
  assert.ok(unusedFactors.unusedDamping, "unused player should be damped");
  assert.equal(unusedFactors.unusedDamping.k, 12);
  assert.ok(Number(byId.get(unused.id).target_price) < unusedFactors.unusedDamping.undampedModelValue);

  const injuredFactors = factors(injured.id);
  assert.equal(injuredFactors.unusedDamping, undefined);
  assert.equal(injuredFactors.unusedSeason.injuryMissed, 18);
  assert.equal(injuredFactors.unusedSeason.k, 0);
  assert.equal(injuredFactors.unusedSeason.applied, false);
  assert.equal(injuredFactors.modelValue, injuredFactors.unusedDamping?.undampedModelValue ?? injuredFactors.modelValue);

  const returnedFactors = factors(returned.id);
  assert.ok(returnedFactors.unusedSeason, "returning player should record unused-season counts");
  assert.equal(returnedFactors.unusedSeason.injuryMissed, 8);
  assert.equal(returnedFactors.unusedSeason.k, 4);
  assert.equal(returnedFactors.unusedSeason.applied, true);
  assert.ok(returnedFactors.unusedSeason.k < unusedFactors.unusedDamping.k);

  const starterFactors = factors(starter.id);
  assert.equal(starterFactors.unusedDamping, undefined);
});

test("a current injury does not erase earlier non-injury misses", () => {
  const fixtures = Array.from({ length: 18 }, (_, i) => ({
    fixtureId: 200 + i,
    date: "2026-09-" + String(i + 1).padStart(2, "0"),
  }));
  const counts = countMissedMatches({
    teamFixtures: fixtures,
    playedFixtureIds: new Set(),
    injuryEvents: [],
    sidelined: [],
    currentlyInjured: true,
    currentInjuryDate: "2026-09-11",
  });
  assert.equal(counts.nonInjuryMissed, 10);
  assert.equal(counts.injuryMissed, 8);
  assert.equal(kFromNonInjuryMissed(counts.nonInjuryMissed), 4);
});
