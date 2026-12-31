import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";
delete process.env.API_FOOTBALL_KEY;

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const { reconcileClubsFromLatestFixtures } = await import("../src/lib/club-assignment.ts");
const { resolveLineups, saveLineups, startedFromSubstitute, knownCount } = await import("../src/lib/player-lineups.ts");
const { captureOriginalClubAudit, recordClubCorrections, repairPriorityLineups, readClubLineupAudit } =
  await import("../src/lib/club-lineup-repair.ts");
const { invalidateMarketCache } = await import("../src/lib/market-cache.ts");

const now = new Date("2027-01-01T00:00:00Z");
                                               
let players      = [];

async function addMatch(p   , fixture        , team        , league        , date        , started                , played = true) {
  await sql(
    "insert into fixtures (api_fixture_id, league_id, league_name, season, match_date, status, home_team_id, home_team_name, away_team_id, away_team_name) values ($1,$2,'League',2026,$3::date,'FT',$4,'Club',1,'Other') on conflict do nothing",
    [fixture, league, date, team],
  );
  await sql(
    "insert into player_match_stats (api_fixture_id, api_player_id, player_id, api_team_id, match_date, league_id, opponent_name, fixture_label, minutes, played, source, started) values ($1,$2,$3,$4,$5::date,$6,'Other','Club vs Other',$7,$8,'test',$9)",
    [fixture, p.api_player_id, p.id, team, date, league, played ? 80 : 0, played, started],
  );
}

async function setOldClub(p   ) {
  await sql(
    "update players set club='Old', api_team_id=920001, league_id=40, league='Championship', season_appearances=1, season_lineups=1, season_minutes=80 where id=$1",
    [p.id],
  );
}

test("setup", async () => {
  await publishDailyValuations("2027-01-01");
  players = await sql   (
    "select id, api_player_id from players where api_player_id is not null and merged_into is null and active=true order by id limit 3",
  );
  assert.equal(players.length, 3);
  await sql(
    "insert into teams (api_team_id,name,short_name,color,league_id,league_name) values (920001,'Old','OLD','#111111',40,'Championship'),(920002,'New','NEW','#222222',39,'Premier League'),(920003,'Outside','OUT','#333333',253,'Major League Soccer')",
  );
});

test("club correction derives starts from the match log", async () => {
  const p = players[0] ;
  await setOldClub(p);
  await addMatch(p, 930001, 920002, 39, "2026-12-10", true);
  await addMatch(p, 930002, 920002, 39, "2026-12-17", false);
  await addMatch(p, 930003, 920002, 39, "2026-12-24", true);
  await reconcileClubsFromLatestFixtures(now);
  const [row] = await sql                                                 (
    "select club, season_lineups from players where id=$1", [p.id],
  );
  assert.equal(row .club, "New");
  assert.equal(row .season_lineups, 2);
});

test("club correction stores null when starts are unknown and preserves a confirmed zero", async () => {
  const p = players[1] ;
  await setOldClub(p);
  await addMatch(p, 930004, 920002, 39, "2026-12-10", null);
  await captureOriginalClubAudit(now);
  const result = await reconcileClubsFromLatestFixtures(now);
  await recordClubCorrections(result.examples);
  let [row] = await sql                                   ("select season_lineups from players where id=$1", [p.id]);
  assert.equal(row .season_lineups, null);

  await sql("update players set season_lineups=0, stats_updated_at='2026-12-31T23:01:55.8Z' where id=$1", [p.id]);
  await sql("delete from game_meta where key='club_lineup_audit_original_v1'");
  await captureOriginalClubAudit(now);
  await repairPriorityLineups(now);
  [row] = await sql                                   ("select season_lineups from players where id=$1", [p.id]);
  assert.equal(row .season_lineups, null);

  await saveLineups([{ apiPlayerId: p.api_player_id, season: 2026, leagueId: 39, teamId: 920002, lineups: 0 }]);
  await setOldClub(p);
  await reconcileClubsFromLatestFixtures(now);
  [row] = await sql                                   ("select season_lineups from players where id=$1", [p.id]);
  assert.equal(row .season_lineups, 0);

  const partial = await resolveLineups({
    playerId: players[0] .id, teamId: 920002, leagueId: 39, season: 2026, appearances: 10, minutes: 800,
  });
  assert.equal(partial, null);
  assert.equal(knownCount(null), null);
  assert.equal(knownCount(0), 0);
  assert.equal(startedFromSubstitute(false), true);
  assert.equal(startedFromSubstitute(true), false);
  assert.equal(startedFromSubstitute(undefined), null);
});

test("a newer fixture outside the synced leagues wins over an older synced fixture", async () => {
  const p = players[2] ;
  await setOldClub(p);
  await addMatch(p, 930005, 920001, 40, "2026-08-20", true);
  await addMatch(p, 930006, 920003, 253, "2026-11-08", true);
  await reconcileClubsFromLatestFixtures(now);
  const [row] = await sql                                                                              (
    "select club, league_id, active, season_lineups from players where id=$1", [p.id],
  );
  assert.equal(row .club, "Outside");
  assert.equal(Number(row .league_id), 253);
  assert.equal(row .active, false);
  assert.equal(row .season_lineups, 1);
  const again = await reconcileClubsFromLatestFixtures(now);
  assert.equal(again.examples.some((e) => e.id === p.id), false);

  const audit = await readClubLineupAudit(now)                                                     ;
  assert.deepEqual(audit.original.original.map((r) => r.id), [players[1] .id]);
});

test("unknown lineups do not penalize the valuation, which uses minutes", async () => {
  const p = players[0] ;
  const values = [];
  for (const lineups of [null, 0, 3]) {
    await sql("update players set season_lineups=$2 where id=$1", [p.id, lineups]);
    invalidateMarketCache();
    await publishDailyValuations("2027-01-01");
    const [row] = await sql                                               (
      "select model_value, target_price from players where id=$1", [p.id],
    );
    values.push([Number(row .model_value), Number(row .target_price)]);
  }
  assert.deepEqual(values[0], values[1]);
  assert.deepEqual(values[0], values[2]);
});
