import assert from "node:assert/strict";
import test from "node:test";

const { clubNameMatchesPlayer, transferDestinationRejected, applyTransferOverrides } = await import(
  "../src/lib/transfer-guard.ts"
);
const { computeExchangeXIValue, LEAGUE_CHANGE_MAX_MOVE, leagueStrengthFor } = await import("../src/lib/valuation.ts");
const { buildReconstructionDays } = await import("../src/lib/reconstruction-inputs.ts");
const { reconstructDailySeries } = await import("../src/lib/price-reconstruction.ts");

test("a club named after the player is rejected", () => {
  assert.equal(clubNameMatchesPlayer("Stones John", "John Stones"), true);
  assert.equal(clubNameMatchesPlayer("Inter", "John Stones"), false);
  assert.equal(
    transferDestinationRejected({
      toTeamId: 99,
      toTeam: "Stones John",
      playerName: "John Stones",
      knownTeamIds: new Set([99]),
    }),
    true,
  );
  assert.equal(
    transferDestinationRejected({
      toTeamId: 505,
      toTeam: "Inter",
      playerName: "John Stones",
      knownTeamIds: new Set([505]),
    }),
    false,
  );
});

test("a confirmed override can suppress or redate a stored transfer", () => {
  const rows = [
    { transfer_date: "2026-06-29", from_team_id: 1, to_team_id: 2, from_team: "Manchester City", to_team: "Inter" },
  ];
  const redated = applyTransferOverrides(rows, [
    {
      stored_date: "2026-06-29",
      from_team: "Manchester City",
      to_team: "Inter",
      action: "redate",
      corrected_date: "2026-07-30",
    },
  ]);
  assert.equal(redated[0].transfer_date, "2026-07-30");
  const suppressed = applyTransferOverrides(rows, [
    {
      stored_date: "2026-06-29",
      from_team: "Manchester City",
      to_team: "Inter",
      action: "suppress",
      corrected_date: null,
    },
  ]);
  assert.equal(suppressed.length, 0);
});

test("a top-5 to next-tier league switch cannot move value by more than 30 percent at full weight", () => {
  const base = {
    age: 31,
    positionGroup: "DF",
    leagueId: 94,
    standingRank: 2,
    leagueTeamCount: 18,
    teamPlayed: 34,
    teamPoints: 70,
    seasonMinutes: 1400,
    seasonRating: 6.8,
    seasonGoals: 1,
    seasonAssists: 1,
    recentAvgRating: 6.8,
    recentGamesCount: 5,
    recentMinutes: 400,
  };
  const prior = leagueStrengthFor(140);
  const uncapped = computeExchangeXIValue(base).modelValue;
  const fromLaLiga = computeExchangeXIValue({
    ...base,
    leagueId: 140,
    leagueStrengthOverride: prior,
  }).modelValue;
  assert.ok(uncapped < fromLaLiga * (1 - LEAGUE_CHANGE_MAX_MOVE), "uncapped league switch should exceed the cap");
  const capped = computeExchangeXIValue({
    ...base,
    priorLeagueStrength: prior,
    leagueChangeWeight: 1,
  }).modelValue;
  assert.ok(capped >= fromLaLiga * (1 - LEAGUE_CHANGE_MAX_MOVE) - 0.02);
  const held = computeExchangeXIValue({
    ...base,
    priorLeagueStrength: prior,
    leagueChangeWeight: 0,
  }).modelValue;
  assert.equal(held, fromLaLiga);
});

test("a club move cannot cut value by more than 40 percent once the phase-in is complete", () => {
  const base = {
    age: 24,
    positionGroup: "DF",
    leagueId: 40,
    standingRank: 18,
    leagueTeamCount: 24,
    teamPlayed: 40,
    teamPoints: 40,
    seasonMinutes: 1800,
    seasonRating: 7.1,
    seasonGoals: 2,
    seasonAssists: 2,
    recentAvgRating: 7.1,
    recentGamesCount: 5,
    recentMinutes: 450,
  };
  const priorMove = {
    leagueId: 39,
    standingRank: 1,
    leagueTeamCount: 20,
    teamPlayed: 38,
    teamPoints: 85,
    leagueStrength: leagueStrengthFor(39),
  };
  const before = computeExchangeXIValue({
    ...base,
    leagueId: 39,
    standingRank: 1,
    leagueTeamCount: 20,
    teamPlayed: 38,
    teamPoints: 85,
  }).modelValue;
  const uncapped = computeExchangeXIValue(base).modelValue;
  assert.ok(uncapped < before * 0.6, "uncapped club and league change should exceed 40 percent");
  const capped = computeExchangeXIValue({
    ...base,
    priorMove,
    leagueChangeWeight: 1,
  }).modelValue;
  assert.ok(capped >= before * 0.6 - 0.05);
  const held = computeExchangeXIValue({
    ...base,
    priorMove,
    leagueChangeWeight: 0,
  }).modelValue;
  assert.equal(held, before);
});

test("a loan keeps part of the parent league and phases the change in after matches", () => {
  const fixtures = [];
  for (const date of ["2026-05-10", "2026-08-16", "2026-08-23", "2026-08-30"]) {
    fixtures.push({
      match_date: date,
      league_id: date === "2026-05-10" ? 140 : 94,
      season: date === "2026-05-10" ? 2025 : 2026,
      home_team_id: date === "2026-05-10" ? 530 : 211,
      away_team_id: date === "2026-05-10" ? 531 : 212,
      home_goals: 1,
      away_goals: 0,
      status: "FT",
    });
  }
  fixtures.push({
    match_date: "2026-05-10",
    league_id: 94,
    season: 2025,
    home_team_id: 211,
    away_team_id: 212,
    home_goals: 2,
    away_goals: 0,
    status: "FT",
  });
  const days = buildReconstructionDays({
    start: "2026-06-21",
    end: "2026-08-30",
    player: { birthDate: "1995-06-17", storedAge: 31, positionGroup: "DF", teamId: 211, leagueId: 94, name: "C. Lenglet" },
    matches: [{
      match_date: "2026-05-10", api_team_id: 530, league_id: 140, minutes: 90, rating: 6.8,
      goals: 0, assists: 1, yellow_cards: 0, red_cards: 0, played: true, season: 2025,
    }],
    transfers: [{
      transfer_date: "2026-06-30", from_team_id: 530, to_team_id: 211,
      from_team: "Atletico Madrid", to_team: "Benfica", fee_text: "Loan",
    }],
    seasonStats: [
      { season: 2025, league_id: 140, team_id: 530, minutes: 1393, rating: 6.78, goals: 0, assists: 1, team_played: 38 },
      { season: 2024, league_id: 140, team_id: 530, minutes: 1976, rating: 7.1, goals: 2, assists: 1, team_played: 38 },
    ],
    fixtures,
  });
  const series = reconstructDailySeries({ days });
  const before = series.points.find((point) => point.date === "2026-06-28").price;
  const summer = series.points.find((point) => point.date === "2026-07-12").price;
  assert.ok(summer > before * 0.9, `loan summer price fell too far: ${before} -> ${summer}`);
  const loanDay = days.find((day) => day.date === "2026-06-30").modelInput;
  assert.equal(loanDay.parentLeagueId, 140);
  assert.equal(loanDay.leagueChangeWeight, 0);
});
