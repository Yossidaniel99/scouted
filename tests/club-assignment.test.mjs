import assert from "node:assert/strict";
import test from "node:test";

process.env.PGLITE_MEMORY = "1";
process.env.NODE_ENV = "test";

const { sql } = await import("../src/lib/db.ts");
const { publishDailyValuations } = await import("../src/lib/universe-sync.ts");
const { reconcileClubsFromLatestFixtures } = await import("../src/lib/club-assignment.ts");

test("latest current-season fixture decides club when league syncs disagree", async () => {
  await publishDailyValuations("2026-12-31");
  const players = await sql(
    "select id, api_player_id, club, league_id, api_team_id from players where api_player_id is not null and merged_into is null order by id limit 3",
  );
  assert.ok(players.length >= 2);
  const player = players[0];

  await sql(
    "insert into teams (api_team_id, name, short_name, color, league_id, league_name) values (900001, 'Old Club', 'OLD', '#111111', 40, 'Championship'), (900002, 'New Club', 'NEW', '#222222', 39, 'Premier League') on conflict (api_team_id) do nothing",
  );
  await sql(
    "update players set club = 'Old Club', api_team_id = 900001, league_id = 40, league = 'Championship', season_minutes = 90 where id = $1",
    [player.id],
  );
  await sql(
    "insert into fixtures (api_fixture_id, league_id, league_name, season, match_date, status, home_team_id, home_team_name, away_team_id, away_team_name) values (910001, 40, 'Championship', 2026, '2026-08-20', 'FT', 900001, 'Old Club', 1, 'Other'), (910002, 39, 'Premier League', 2026, '2026-12-20', 'FT', 900002, 'New Club', 1, 'Other'), (910003, 40, 'Championship', 2025, '2026-05-02', 'FT', 900004, 'Last Season Club', 1, 'Other') on conflict (api_fixture_id) do nothing",
  );
  await sql(
    "insert into player_match_stats (api_fixture_id, api_player_id, player_id, api_team_id, match_date, league_id, opponent_name, fixture_label, minutes, played, source) values (910001, $1, $2, 900001, '2026-08-20', 40, 'Other', 'Old Club vs Other', 90, true, 'test'), (910002, $1, $2, 900002, '2026-12-20', 39, 'Other', 'New Club vs Other', 70, true, 'test') on conflict (api_fixture_id, api_player_id) do nothing",
    [player.api_player_id, player.id],
  );

  const result = await reconcileClubsFromLatestFixtures(new Date("2027-01-01T00:00:00Z"));
  assert.ok(result.examples.some((row) => row.id === player.id && row.newClub === "New Club"));
  const after = await sql("select club, api_team_id, league_id, league, season_minutes from players where id = $1", [player.id]);
  assert.equal(after[0].club, "New Club");
  assert.equal(Number(after[0].api_team_id), 900002);
  assert.equal(Number(after[0].league_id), 39);
  assert.equal(after[0].league, "Premier League");
  assert.equal(Number(after[0].season_minutes), 70);

  const again = await reconcileClubsFromLatestFixtures(new Date("2027-01-01T00:00:00Z"));
  assert.equal(again.examples.some((row) => row.id === player.id), false);
});

test("a previous-season fixture does not override the current club", async () => {
  const players = await sql(
    "select id, api_player_id from players where api_player_id is not null and merged_into is null order by id offset 2 limit 1",
  );
  const player = players[0];
  await sql(
    "insert into teams (api_team_id, name, short_name, color, league_id, league_name) values (900003, 'Summer Club', 'SUM', '#333333', 39, 'Premier League'), (900004, 'Last Season Club', 'LST', '#444444', 40, 'Championship') on conflict (api_team_id) do nothing",
  );
  await sql(
    "update players set club = 'Summer Club', api_team_id = 900003, league_id = 39, league = 'Premier League' where id = $1",
    [player.id],
  );
  await sql(
    "insert into fixtures (api_fixture_id, league_id, league_name, season, match_date, status, home_team_id, home_team_name, away_team_id, away_team_name) values (910003, 40, 'Championship', 2025, '2026-05-02', 'FT', 900004, 'Last Season Club', 1, 'Other') on conflict (api_fixture_id) do nothing",
  );
  await sql(
    "insert into player_match_stats (api_fixture_id, api_player_id, player_id, api_team_id, match_date, league_id, opponent_name, fixture_label, minutes, played, source) values (910003, $1, $2, 900004, '2026-05-02', 40, 'Other', 'Last Season Club vs Other', 90, true, 'test') on conflict (api_fixture_id, api_player_id) do nothing",
    [player.api_player_id, player.id],
  );
  await reconcileClubsFromLatestFixtures(new Date("2027-01-01T00:00:00Z"));
  const after = await sql("select club, api_team_id from players where id = $1", [player.id]);
  assert.equal(after[0].club, "Summer Club");
  assert.equal(Number(after[0].api_team_id), 900003);
});
