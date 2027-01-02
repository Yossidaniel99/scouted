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

test("a later move is capped against the club the player just left", () => {
  const fixtures = [];
  const add = (team, league, season, dates) => {
    for (const date of dates) {
      fixtures.push({
        match_date: date,
        league_id: league,
        season,
        home_team_id: team,
        away_team_id: team + 1,
        home_goals: 1,
        away_goals: 0,
        status: "FT",
      });
    }
  };
  add(51, 39, 2025, ["2026-05-24"]);
  add(51, 39, 2026, ["2026-08-22", "2026-08-29"]);
  add(59, 40, 2025, ["2026-01-10", "2026-02-14", "2026-04-18", "2026-05-02"]);
  add(69, 40, 2025, ["2026-05-02"]);
  add(69, 40, 2026, ["2026-08-15", "2026-08-22", "2026-08-29", "2026-09-05", "2026-09-12"]);
  const days = buildReconstructionDays({
    start: "2026-01-01",
    end: "2026-09-12",
    player: { birthDate: "2001-11-09", storedAge: 24, positionGroup: "DF", teamId: 69, leagueId: 40, name: "Eiran Cashin" },
    matches: [
      { match_date: "2026-02-14", api_team_id: 59, league_id: 40, minutes: 90, rating: 7.1, goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2025 },
      { match_date: "2026-08-22", api_team_id: 51, league_id: 39, minutes: 90, rating: 6.9, goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2026 },
    ],
    transfers: [
      { transfer_date: "2026-01-05", from_team_id: 51, to_team_id: 59, from_team: "Brighton", to_team: "Blackburn", fee_text: "Loan" },
      { transfer_date: "2026-05-30", from_team_id: 59, to_team_id: 51, from_team: "Blackburn", to_team: "Brighton", fee_text: "Return from loan" },
      { transfer_date: "2026-09-01", from_team_id: 51, to_team_id: 69, from_team: "Brighton", to_team: "Derby", fee_text: "Loan" },
    ],
    seasonStats: [
      { season: 2025, league_id: 40, team_id: 59, minutes: 1800, rating: 6.9, goals: 1, assists: 1, team_played: 46 },
      { season: 2024, league_id: 40, team_id: 69, minutes: 3000, rating: 7.1, goals: 2, assists: 1, team_played: 46 },
    ],
    fixtures,
  });
  const moveDay = days.find((day) => day.date === "2026-09-01").modelInput;
  assert.equal(moveDay.priorMove?.leagueId, 39);
  assert.equal(moveDay.leagueChangeWeight, 0);
  assert.equal(moveDay.parentLeagueId, 39);
  const series = reconstructDailySeries({ days });
  const before = series.points.find((point) => point.date === "2026-08-30").price;
  const trough = Math.min(
    ...series.points.filter((point) => point.date >= "2026-09-01").map((point) => point.price),
  );
  assert.ok(trough >= before * 0.6 - 0.05, `later move fell past the cap: ${before} -> ${trough}`);
});

test("minutes from before a move are not divided by the new club's earlier matches", () => {
  const fixtures = [];
  for (const date of ["2026-05-17", "2026-08-23", "2026-08-30"]) {
    fixtures.push({
      match_date: date,
      league_id: 39,
      season: date < "2026-07-01" ? 2025 : 2026,
      home_team_id: 36,
      away_team_id: 40,
      home_goals: 1,
      away_goals: 0,
      status: "FT",
    });
  }
  for (const date of ["2026-05-10", "2026-08-16", "2026-08-23", "2026-08-30", "2026-09-07", "2026-09-14", "2026-09-20"]) {
    fixtures.push({
      match_date: date,
      league_id: 94,
      season: date < "2026-07-01" ? 2025 : 2026,
      home_team_id: 230,
      away_team_id: 231,
      home_goals: 1,
      away_goals: 1,
      status: "FT",
    });
  }
  const days = buildReconstructionDays({
    start: "2026-08-01",
    end: "2026-09-20",
    player: { birthDate: "2007-03-01", storedAge: 19, positionGroup: "DF", teamId: 230, leagueId: 94, name: "Samuel Amissah" },
    matches: [
      { match_date: "2026-05-17", api_team_id: 36, league_id: 39, minutes: 70, rating: 6.8, goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2025 },
      { match_date: "2026-08-23", api_team_id: 36, league_id: 39, minutes: 20, rating: 6.5, goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2026 },
    ],
    transfers: [
      { transfer_date: "2026-08-30", from_team_id: 36, to_team_id: 230, from_team: "Fulham", to_team: "Estoril", fee_text: "Loan" },
    ],
    seasonStats: [],
    fixtures,
  });
  const before = days.find((day) => day.date === "2026-08-29").modelInput;
  const after = days.find((day) => day.date === "2026-09-07").modelInput;
  assert.ok(before.baseline && after.baseline);
  assert.ok(
    after.baseline.minutesShare >= before.baseline.minutesShare * 0.8,
    `pre-move minutes were diluted: ${before.baseline.minutesShare} -> ${after.baseline.minutesShare}`,
  );
  const series = reconstructDailySeries({ days });
  const pre = series.points.find((point) => point.date === "2026-08-29").price;
  const trough = Math.min(
    ...series.points.filter((point) => point.date >= "2026-08-30").map((point) => point.price),
  );
  assert.ok(trough >= pre * 0.6 - 0.05, `registration gap fell past the cap: ${pre} -> ${trough}`);
});

test("a move onto a club that has already started the season stays inside the cap", () => {
  const fixtures = [];
  for (const date of ["2026-05-17"]) {
    fixtures.push({
      match_date: date, league_id: 78, season: 2025, home_team_id: 173, away_team_id: 174,
      home_goals: 1, away_goals: 0, status: "FT",
    });
  }
  for (const date of ["2026-08-09", "2026-08-16", "2026-08-23", "2026-08-30", "2026-09-13"]) {
    fixtures.push({
      match_date: date, league_id: 88, season: 2026, home_team_id: 197, away_team_id: 198,
      home_goals: 1, away_goals: 0, status: "FT",
    });
  }
  const days = buildReconstructionDays({
    start: "2026-08-01",
    end: "2026-09-13",
    player: { birthDate: "1999-07-01", storedAge: 26, positionGroup: "DF", teamId: 197, leagueId: 88, name: "Lutsharel Geertruida" },
    matches: [
      { match_date: "2026-05-17", api_team_id: 173, league_id: 78, minutes: 90, rating: 7.0, goals: 0, assists: 1, yellow_cards: 0, red_cards: 0, played: true, season: 2025 },
    ],
    transfers: [
      { transfer_date: "2026-08-21", from_team_id: 173, to_team_id: 197, from_team: "RB Leipzig", to_team: "PSV", fee_text: "Loan" },
    ],
    seasonStats: [
      { season: 2025, league_id: 39, team_id: 71, minutes: 1715, rating: 6.83, goals: 0, assists: 0, team_played: 30 },
      { season: 2024, league_id: 78, team_id: 173, minutes: 3041, rating: 7.41, goals: 8, assists: 5, team_played: 34 },
    ],
    fixtures,
  });
  const before = computeExchangeXIValue(days.find((day) => day.date === "2026-08-16").modelInput).modelValue;
  for (const day of days.filter((item) => item.date >= "2026-08-21")) {
    const value = computeExchangeXIValue(day.modelInput).modelValue;
    assert.ok(value >= before * 0.6 - 0.05, `${day.date} fell past the cap: ${before} -> ${value}`);
  }
});

test("a regular starter stays within 40 percent of the pre-move value after the new season is weighted in", () => {
  const fixtures = [];
  fixtures.push({
    match_date: "2026-05-16", league_id: 78, season: 2025, home_team_id: 173, away_team_id: 174,
    home_goals: 1, away_goals: 0, status: "FT",
  });
  const psv = ["2026-08-09", "2026-08-16", "2026-08-23", "2026-08-30", "2026-09-05", "2026-09-13", "2026-09-20", "2026-09-27", "2026-10-04", "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08"];
  for (const date of ["2026-05-17", ...psv]) {
    fixtures.push({
      match_date: date, league_id: 88, season: date < "2026-07-01" ? 2025 : 2026,
      home_team_id: 197, away_team_id: 198, home_goals: 1, away_goals: 0, status: "FT",
    });
  }
  const matches = [
    { match_date: "2026-05-17", api_team_id: 173, league_id: 78, minutes: 90, rating: 6.83, goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2025 },
  ];
  for (const date of psv.filter((item) => item >= "2026-09-05")) {
    matches.push({
      match_date: date, api_team_id: 197, league_id: 88, minutes: 90, rating: 7.3,
      goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, played: true, season: 2026,
    });
  }
  const days = buildReconstructionDays({
    start: "2026-08-01",
    end: "2026-11-08",
    player: { birthDate: "1999-07-01", storedAge: 26, positionGroup: "DF", teamId: 197, leagueId: 88, name: "Lutsharel Geertruida" },
    matches,
    transfers: [{ transfer_date: "2026-08-21", from_team_id: 173, to_team_id: 197, from_team: "RB Leipzig", to_team: "PSV", fee_text: "Loan" }],
    seasonStats: [
      { season: 2025, league_id: 39, team_id: 71, minutes: 1715, rating: 6.83, goals: 0, assists: 0, team_played: 30 },
      { season: 2024, league_id: 78, team_id: 173, minutes: 3041, rating: 7.41, goals: 8, assists: 5, team_played: 34 },
    ],
    fixtures,
  });
  const before = computeExchangeXIValue(days.find((day) => day.date === "2026-08-16").modelInput).modelValue;
  const later = computeExchangeXIValue(days.find((day) => day.date === "2026-11-08").modelInput);
  assert.ok(later.minutesShare >= 0.55);
  assert.ok(later.modelValue >= before * 0.6 - 0.05, `starter fell past the cap: ${before} -> ${later.modelValue}`);
});
